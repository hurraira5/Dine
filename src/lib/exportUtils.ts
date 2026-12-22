import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { SuperCustomerRecord } from '../../shared/types.ts';
import { formatDateOnly, formatPKRCode } from './api.ts';

function sanitizeCsvCell(val: string): string {
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

export function exportCustomersToExcel(
  customers: SuperCustomerRecord[],
  filterLabel: string
): void {
  const rows = customers.map((c, idx) => ({
    '#': idx + 1,
    Restaurant: sanitizeCsvCell(c.restaurantName),
    'Customer Name': sanitizeCsvCell(c.name),
    Mobile: sanitizeCsvCell(c.mobile),
    Email: sanitizeCsvCell(c.email || '—'),
    'Delivery Area': sanitizeCsvCell(c.lastDeliveryArea || '—'),
    'Delivery Address': sanitizeCsvCell(c.lastDeliveryAddress || '—'),
    'Total Orders': c.ordersCount,
    'Total Spent (PKR)': Math.round(c.totalSpent),
    'Last Order #': sanitizeCsvCell(c.lastOrderNumber),
    'Last Order Date': formatDateOnly(c.lastOrderAt),
    Status: c.redacted ? 'Redacted' : 'Active',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 5 },
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
    { wch: 24 },
    { wch: 24 },
    { wch: 32 },
    { wch: 12 },
    { wch: 16 },
    { wch: 14 },
    { wch: 15 },
    { wch: 10 },
  ];

  const summaryRows = [
    { Metric: 'Export Scope', Value: filterLabel },
    { Metric: 'Generated At', Value: new Date().toLocaleString('en-PK') },
    { Metric: 'Total Customers', Value: customers.length },
    {
      Metric: 'Combined Orders Count',
      Value: customers.reduce((s, c) => s + c.ordersCount, 0),
    },
    {
      Metric: 'Combined Revenue (PKR)',
      Value: Math.round(customers.reduce((s, c) => s + c.totalSpent, 0)),
    },
  ];
  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 24 }, { wch: 36 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Summary');

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `dinegrid-customers-${dateTag}.xlsx`);
}

export function exportCustomersToPdf(
  customers: SuperCustomerRecord[],
  platformName: string,
  filterLabel: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFillColor(24, 24, 27); // Obsidian dark header
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 68, 'F');

  doc.setFillColor(234, 88, 12); // Orange accent strip
  doc.rect(0, 68, doc.internal.pageSize.getWidth(), 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(`${platformName} — Customer Directory Report`, 32, 32);

  doc.setFontSize(9.5);
  doc.setTextColor(212, 212, 216);
  const totalRevenue = customers.reduce((s, c) => s + c.totalSpent, 0);
  doc.text(
    `Scope: ${filterLabel}  |  Customers: ${customers.length}  |  Total Spend: ${formatPKRCode(totalRevenue)}  |  Generated: ${new Date().toLocaleString('en-PK')}`,
    32,
    52
  );

  const tableRows = customers.map((c, idx) => [
    String(idx + 1),
    c.restaurantName,
    c.name,
    c.mobile,
    c.email || '—',
    c.lastDeliveryArea || '—',
    String(c.ordersCount),
    formatPKRCode(c.totalSpent),
    `${c.lastOrderNumber} (${formatDateOnly(c.lastOrderAt)})`,
  ]);

  autoTable(doc, {
    startY: 86,
    head: [
      [
        '#',
        'Restaurant',
        'Customer Name',
        'Mobile',
        'Email',
        'Area',
        'Orders',
        'Total Spent',
        'Last Order',
      ],
    ],
    body: tableRows,
    styles: {
      fontSize: 8.5,
      cellPadding: 5,
      textColor: [24, 24, 27],
    },
    headStyles: {
      fillColor: [234, 88, 12],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [250, 250, 249],
    },
    columnStyles: {
      0: { cellWidth: 24 },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`dinegrid-customers-${dateTag}.pdf`);
}
