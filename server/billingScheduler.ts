import type { Invoice, InvoiceBranchLine, Order } from '../shared/types.ts';
import { db, generateNextUniqueInvoiceNumber } from './db.ts';
import { calculateBranchCommission, resolveTenantBillingConfig } from './money.ts';
import { generateId } from './security.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function formatPeriodRange(startMs: number, endMs: number): string {
  const fmt = (ms: number) =>
    new Date(ms).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return `${fmt(startMs)} – ${fmt(endMs)}`;
}

// Scheduled 30-day cycle invoice generator with downtime recovery and duplicate prevention
export function runScheduledBillingCycle(now = new Date()): {
  generatedCount: number;
  generatedInvoices: Invoice[];
} {
  const nowMs = now.getTime();
  const generatedInvoices: Invoice[] = [];

  db.transaction((draft) => {
    for (const rest of draft.restaurants) {
      if (rest.archived) continue;

      const cycleDays = rest.billingCycleDays || 30;
      const cycleMs = cycleDays * DAY_MS;
      const activatedMs = Date.parse(rest.activatedAt || rest.createdAt);
      if (Number.isNaN(activatedMs) || activatedMs > nowMs) continue;

      const completedCycles = Math.floor((nowMs - activatedMs) / cycleMs);
      if (completedCycles < 1) continue;

      const restBranches = draft.branches.filter((b) => b.restaurantId === rest.id);

      for (let cycle = 1; cycle <= completedCycles; cycle++) {
        const startMs = activatedMs + (cycle - 1) * cycleMs;
        const endMs = activatedMs + cycle * cycleMs;
        const periodStart = new Date(startMs).toISOString().slice(0, 10);
        const periodEnd = new Date(endMs).toISOString().slice(0, 10);

        // Database-level duplicate prevention safeguard:
        // check by (restaurantId, cycleNumber) OR matching (restaurantId, periodStart, periodEnd)
        const duplicateExists = draft.invoices.some(
          (inv) =>
            inv.restaurantId === rest.id &&
            inv.status !== 'voided' &&
            (inv.cycleNumber === cycle ||
              (inv.periodStart === periodStart && inv.periodEnd === periodEnd))
        );
        if (duplicateExists) continue;

        const cycleOrders: Order[] = draft.orders.filter((o) => {
          if (o.restaurantId !== rest.id || o.archived) return false;
          const t = Date.parse(o.createdAt);
          return !Number.isNaN(t) && t >= startMs && t < endMs;
        });

        const tenantBilling = resolveTenantBillingConfig(rest, draft.platformSettings);
        const lines: InvoiceBranchLine[] = restBranches.map((br) => {
          const stats = calculateBranchCommission(cycleOrders, br, rest);
          return {
            branchId: br.id,
            branchName: br.name,
            isFirstBranch: br.isFirstBranch,
            billingMode: stats.billingMode,
            monthlyFee: stats.fixedBranchFee,
            perOrderFee: stats.perOrderFee,
            orderServiceFee: stats.orderServiceFee,
            commissionEnabled: stats.commissionEnabled,
            commissionRate: stats.commissionRate,
            countedOrdersCount: stats.countedOrdersCount,
            preDiscountSales: stats.preDiscountSales,
            dineInSales: stats.dineInSales,
            webSales: stats.webSales,
            posSales: stats.posSales,
            totalDiscountsGiven: stats.totalDiscountsGiven,
            finalCollectedSales: stats.finalCollectedSales,
            commissionAmount: stats.commissionAmount,
            branchTotal: stats.branchTotal,
          };
        });

        const invoiceNumber = generateNextUniqueInvoiceNumber(draft);
        const issueDate = new Date(nowMs).toISOString().slice(0, 10);
        const dueMs = nowMs + (draft.platformSettings.invoiceDueDays || 10) * DAY_MS;
        const dueDate = new Date(dueMs).toISOString().slice(0, 10);

        const invoice: Invoice = {
          id: generateId('inv'),
          invoiceNumber,
          restaurantId: rest.id,
          restaurantName: rest.name,
          billingMonth: periodEnd.slice(0, 7),
          billingMode: tenantBilling.billingMode,
          perOrderFee: tenantBilling.billingMode === 'PER_ORDER' ? tenantBilling.perOrderFee : 0,
          commissionEnabled: tenantBilling.commissionEnabled,
          cycleNumber: cycle,
          periodStart,
          periodEnd,
          periodLabel: `${formatPeriodRange(startMs, endMs)} (Cycle #${cycle})`,
          issueDate,
          generatedBy: 'scheduler',
          status: 'unpaid',
          visibleToBoss: true,
          createdAt: new Date(nowMs).toISOString(),
          dueDate,
          lines,
          totalFixedFee: lines.reduce((s, l) => s + l.monthlyFee, 0),
          totalOrderServiceFee:
            Math.round(lines.reduce((s, l) => s + (l.orderServiceFee || 0), 0) * 100) / 100,
          totalPreDiscountSales: lines.reduce((s, l) => s + l.preDiscountSales, 0),
          totalDiscountsGiven: lines.reduce((s, l) => s + l.totalDiscountsGiven, 0),
          totalFinalSales: lines.reduce((s, l) => s + l.finalCollectedSales, 0),
          totalCommission: lines.reduce((s, l) => s + l.commissionAmount, 0),
          grandTotal:
            Math.round(lines.reduce((s, l) => s + l.branchTotal, 0) * 100) / 100,
        };

        draft.invoices.unshift(invoice);
        generatedInvoices.push(invoice);

        draft.activityLogs.unshift({
          id: generateId('log'),
          at: new Date(nowMs).toISOString(),
          userName: 'Billing Scheduler',
          role: 'system',
          restaurantId: rest.id,
          restaurantName: rest.name,
          action: 'INVOICE_AUTO_GENERATED',
          newValue: `${invoice.invoiceNumber} (${invoice.periodLabel}, PKR ${invoice.grandTotal.toLocaleString()})`,
          ipAddress: '127.0.0.1',
          protectedRetention: true,
        });
      }
    }

    // Mark unpaid invoices past dueDate as overdue automatically
    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    for (const inv of draft.invoices) {
      if (inv.status === 'unpaid' && inv.dueDate < todayStr) {
        inv.status = 'overdue';
      }
    }

    draft.lastSchedulerRunAt = new Date(nowMs).toISOString();
  });

  return {
    generatedCount: generatedInvoices.length,
    generatedInvoices,
  };
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startBillingScheduler(): void {
  // Recover any missed 30-day cycles immediately on startup
  const startupResult = runScheduledBillingCycle();
  if (startupResult.generatedCount > 0) {
    console.log(
      `[BillingScheduler] Recovered & generated ${startupResult.generatedCount} 30-day cycle invoice(s).`
    );
  }
  if (schedulerTimer) clearInterval(schedulerTimer);
  // Run hourly even when no user is logged in
  schedulerTimer = setInterval(() => {
    try {
      const res = runScheduledBillingCycle();
      if (res.generatedCount > 0) {
        console.log(`[BillingScheduler] Generated ${res.generatedCount} 30-day cycle invoice(s).`);
      }
    } catch (err) {
      console.error('[BillingScheduler] Cycle check error:', err);
    }
  }, 60 * 60 * 1000);
}
