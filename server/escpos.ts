import net from 'net';
import type {
  Branch,
  Order,
  PlatformReceiptSettings,
  PrinterConfig,
  ReceiptTemplateId,
} from '../shared/types.ts';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD = {
  INIT: Buffer.from([ESC, 0x40]),
  ALIGN_LEFT: Buffer.from([ESC, 0x61, 0x00]),
  ALIGN_CENTER: Buffer.from([ESC, 0x61, 0x01]),
  ALIGN_RIGHT: Buffer.from([ESC, 0x61, 0x02]),
  BOLD_ON: Buffer.from([ESC, 0x45, 0x01]),
  BOLD_OFF: Buffer.from([ESC, 0x45, 0x00]),
  SIZE_NORMAL: Buffer.from([GS, 0x21, 0x00]),
  SIZE_DOUBLE_HEIGHT: Buffer.from([GS, 0x21, 0x01]),
  SIZE_DOUBLE_BOTH: Buffer.from([GS, 0x21, 0x11]),
  CUT_PARTIAL: Buffer.from([GS, 0x56, 0x42, 0x03]),
};

function sanitizeAscii(input: string): string {
  return input
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function colsForPaper(width: 80 | 88): number {
  return width === 88 ? 48 : 42;
}

function twoColLine(left: string, right: string, widthCols: number): Buffer {
  const l = sanitizeAscii(left);
  const r = sanitizeAscii(right);
  const maxLeft = Math.max(8, widthCols - r.length - 1);
  const clippedLeft = l.length > maxLeft ? l.slice(0, maxLeft - 1) + '.' : l;
  const spaces = Math.max(1, widthCols - clippedLeft.length - r.length);
  return Buffer.from(`${clippedLeft}${' '.repeat(spaces)}${r}\n`, 'ascii');
}

function textLine(text: string): Buffer {
  return Buffer.from(`${sanitizeAscii(text)}\n`, 'ascii');
}

function dividerLine(char: string, cols: number): Buffer {
  return Buffer.from(`${char.repeat(cols)}\n`, 'ascii');
}

function formatPKRAscii(amount: number): string {
  return `Rs. ${Math.round(amount).toLocaleString('en-US')}`;
}

export function buildKotEscPosBuffer(params: {
  order: Order;
  branch: Branch;
  paperWidth?: 80 | 88;
}): Buffer {
  const { order, branch, paperWidth = 80 } = params;
  const cols = colsForPaper(paperWidth);
  const chunks: Buffer[] = [CMD.INIT, CMD.ALIGN_CENTER];

  chunks.push(CMD.BOLD_ON, textLine('*** KITCHEN ORDER TICKET ***'), CMD.BOLD_OFF);
  chunks.push(CMD.SIZE_DOUBLE_BOTH, CMD.BOLD_ON, textLine(order.orderNumber), CMD.SIZE_NORMAL, CMD.BOLD_OFF);
  chunks.push(
    CMD.BOLD_ON,
    textLine(
      `${order.source === 'pos' ? '[POS] ' : '[WEB] '}${order.orderType.replace('_', ' ').toUpperCase()}${order.tableNumber ? ` | TABLE ${order.tableNumber}` : ''}`
    ),
    CMD.BOLD_OFF
  );
  chunks.push(textLine(`${branch.name} | ${new Date(order.createdAt).toLocaleString('en-PK')}`));
  chunks.push(CMD.ALIGN_LEFT, dividerLine('=', cols));

  for (const item of order.items) {
    chunks.push(CMD.SIZE_DOUBLE_HEIGHT, CMD.BOLD_ON, textLine(`${item.quantity}x ${item.name}`), CMD.SIZE_NORMAL, CMD.BOLD_OFF);
    if (item.variationName) {
      chunks.push(textLine(`   Option: ${item.variationName}`));
    }
    if (item.addons.length > 0) {
      chunks.push(textLine(`   + ${item.addons.map((a) => a.name).join(', ')}`));
    }
    if (item.notes) {
      chunks.push(CMD.BOLD_ON, textLine(`   NOTE: ${item.notes}`), CMD.BOLD_OFF);
    }
    chunks.push(Buffer.from([LF]));
  }

  chunks.push(dividerLine('-', cols));
  if (order.customer.notes) {
    chunks.push(CMD.BOLD_ON, textLine(`ORDER NOTE: ${order.customer.notes}`), CMD.BOLD_OFF);
  }
  chunks.push(CMD.ALIGN_CENTER, textLine(`PREP TIME: ${order.estimatedPrepMinutes} MIN | NO PRICES`));
  chunks.push(Buffer.from([LF, LF, LF]), CMD.CUT_PARTIAL);
  return Buffer.concat(chunks);
}

export function buildReceiptEscPosBuffer(params: {
  order: Order;
  restaurantName: string;
  branch: Branch;
  receiptSettings: PlatformReceiptSettings;
  templateId: ReceiptTemplateId;
  paperWidth?: 80 | 88;
}): Buffer {
  const { order, restaurantName, branch, receiptSettings, templateId, paperWidth = 80 } = params;
  const cols = colsForPaper(paperWidth);
  const chunks: Buffer[] = [CMD.INIT, CMD.ALIGN_CENTER];

  const dividerChar =
    templateId === 'bold_boxed' ? '=' : templateId === 'compact_minimal' ? '.' : '-';

  if (receiptSettings.headerText.trim()) {
    chunks.push(textLine(receiptSettings.headerText.trim()));
  }

  chunks.push(
    templateId === 'bold_boxed' ? CMD.SIZE_DOUBLE_BOTH : CMD.SIZE_DOUBLE_HEIGHT,
    CMD.BOLD_ON,
    textLine(restaurantName),
    CMD.SIZE_NORMAL,
    CMD.BOLD_OFF
  );
  chunks.push(CMD.BOLD_ON, textLine(`${branch.name} Branch`), CMD.BOLD_OFF);
  if (templateId !== 'compact_minimal') {
    chunks.push(textLine(branch.address));
  }
  chunks.push(textLine(branch.phone));

  chunks.push(CMD.ALIGN_LEFT, dividerLine(dividerChar, cols));
  chunks.push(twoColLine('Order #:', order.orderNumber, cols));
  chunks.push(
    twoColLine(
      'Channel / Type:',
      `${order.source === 'pos' ? 'POS' : 'WEB'} / ${order.orderType.replace('_', ' ').toUpperCase()}${order.tableNumber ? ` (T:${order.tableNumber})` : ''}`,
      cols
    )
  );
  chunks.push(twoColLine('Date:', new Date(order.createdAt).toLocaleString('en-PK'), cols));
  chunks.push(
    twoColLine(
      'Payment:',
      `${(order.paymentChannel || order.paymentMethod).replace(/_/g, ' ').toUpperCase()} (${order.paymentStatus.toUpperCase()})`,
      cols
    )
  );
  if (order.paymentStatus === 'refunded') {
    chunks.push(CMD.BOLD_ON, textLine(`*** REFUNDED (${order.refundReason || 'Voided'}) ***`), CMD.BOLD_OFF);
  }
  if (order.assignedRiderName) {
    chunks.push(twoColLine('Rider:', order.assignedRiderName, cols));
  }
  chunks.push(dividerLine(dividerChar, cols));

  chunks.push(
    CMD.BOLD_ON,
    textLine(`${order.customer.title ? `${order.customer.title} ` : ''}${order.customer.fullName}`),
    CMD.BOLD_OFF
  );
  if (order.customer.mobile && order.customer.mobile !== 'N/A') {
    chunks.push(textLine(`Tel: ${order.customer.mobile}`));
  }
  if (order.orderType === 'delivery' && order.customer.deliveryAddress) {
    chunks.push(
      textLine(
        `${order.customer.deliveryAddress}${order.customer.deliveryArea ? ` (${order.customer.deliveryArea})` : ''}`
      )
    );
  }
  if (order.customer.changeRequest && order.customer.changeRequest > 0) {
    chunks.push(CMD.BOLD_ON, textLine(`Change For: ${formatPKRAscii(order.customer.changeRequest)}`), CMD.BOLD_OFF);
  }
  chunks.push(dividerLine(dividerChar, cols));

  for (const item of order.items) {
    const label = `${item.quantity}x ${item.name}${item.variationName ? ` (${item.variationName})` : ''}`;
    chunks.push(twoColLine(label, formatPKRAscii(item.lineTotal), cols));
    if (item.addons.length > 0 && templateId !== 'compact_minimal') {
      chunks.push(textLine(`  + ${item.addons.map((a) => a.name).join(', ')}`));
    }
  }

  chunks.push(dividerLine(dividerChar, cols));
  chunks.push(twoColLine('Subtotal:', formatPKRAscii(order.preDiscountTotal), cols));
  if (order.discountAmount > 0) {
    chunks.push(
      twoColLine(
        `Discount (${order.discountCode || order.discountName || 'Promo'}):`,
        `-${formatPKRAscii(order.discountAmount)}`,
        cols
      )
    );
  }
  const taxTitle = `${order.taxName || branch.taxName || 'Tax'} (${order.taxRate}%${order.taxInclusive ? ' incl.' : ''}):`;
  chunks.push(twoColLine(taxTitle, formatPKRAscii(order.taxAmount), cols));
  if (order.deliveryCharge > 0) {
    chunks.push(twoColLine('Delivery Charge:', formatPKRAscii(order.deliveryCharge), cols));
  }
  chunks.push(dividerLine('=', cols));
  chunks.push(
    CMD.SIZE_DOUBLE_HEIGHT,
    CMD.BOLD_ON,
    twoColLine('GRAND TOTAL', formatPKRAscii(order.finalTotal), cols),
    CMD.SIZE_NORMAL,
    CMD.BOLD_OFF
  );
  if (typeof order.cashTendered === 'number' && order.cashTendered > 0) {
    chunks.push(twoColLine('Cash Received:', formatPKRAscii(order.cashTendered), cols));
    chunks.push(twoColLine('Change Returned:', formatPKRAscii(order.changeDue || 0), cols));
  }
  chunks.push(dividerLine(dividerChar, cols));

  if (order.bookedByName || order.bookedByRole || order.bookedByUserCode) {
    chunks.push(CMD.ALIGN_LEFT);
    chunks.push(
      textLine(
        `User: ${order.bookedByRole || 'Staff'} | ID: ${order.bookedByUserCode || '------'}`
      )
    );
    chunks.push(textLine(`Name: ${order.bookedByName || 'Unknown'}`));
    chunks.push(dividerLine(dividerChar, cols));
  }

  if (receiptSettings.footerText.trim()) {
    chunks.push(CMD.ALIGN_CENTER, textLine(receiptSettings.footerText.trim()));
  } else {
    chunks.push(CMD.ALIGN_CENTER, textLine(`Thank you for ordering from ${restaurantName}`));
  }

  if (receiptSettings.reviewQrUrl || receiptSettings.reviewQrDescription?.trim()) {
    chunks.push(dividerLine(dividerChar, cols), CMD.ALIGN_CENTER);
    if (receiptSettings.reviewQrDescription?.trim()) {
      chunks.push(textLine(receiptSettings.reviewQrDescription.trim()));
    }
    if (receiptSettings.reviewQrUrl) {
      chunks.push(textLine('[QR Code available on Digital Receipt]'));
    }
  }

  chunks.push(Buffer.from([LF, LF, LF]), CMD.CUT_PARTIAL);
  return Buffer.concat(chunks);
}

export function isAllowedPrintBridgeUrl(rawUrl: string): { ok: boolean; error?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Print bridge URL must use http:// or https://.' };
    }
    const host = parsed.hostname.toLowerCase();
    // Prevent cloud instance metadata SSRF
    if (host === '169.254.169.254' || host === 'metadata.google.internal') {
      return { ok: false, error: 'Disallowed print bridge host.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid print bridge URL.' };
  }
}

async function sendTcpEscPos(ip: string, port: number, payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(1800);
    socket.on('timeout', () => {
      done(new Error(`Connection timed out reaching ${ip}:${port}.`));
    });
    socket.on('error', (err) => {
      done(err);
    });
    socket.connect(port, ip, () => {
      socket.write(payload, (writeErr) => {
        if (writeErr) {
          done(writeErr);
        } else {
          socket.end();
          done();
        }
      });
    });
  });
}

export async function dispatchDirectPrint(params: {
  printer: PrinterConfig;
  payload: Buffer;
  jobLabel: string;
}): Promise<{ delivery: 'network' | 'print_bridge' | 'browser_direct'; escposBase64: string }> {
  const { printer, payload, jobLabel } = params;
  const escposBase64 = payload.toString('base64');

  if (printer.status === 'offline') {
    throw new Error(
      `Printer "${printer.name}" is disconnected/offline. Bring it online or select a connected printer.`
    );
  }

  if (printer.connectionType === 'network') {
    const ip = printer.ipAddress?.trim();
    const port = printer.port || 9100;
    if (!ip) {
      throw new Error(`Network printer "${printer.name}" has no IP address configured.`);
    }
    try {
      for (let i = 0; i < Math.max(1, printer.copies || 1); i++) {
        await sendTcpEscPos(ip, port, payload);
      }
      return { delivery: 'network', escposBase64 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      throw new Error(
        `Could not send ${jobLabel} to network printer "${printer.name}" (${ip}:${port}): ${msg}`
      );
    }
  }

  if (printer.connectionType === 'print_bridge' || (printer.connectionType === 'usb' && printer.bridgeUrl)) {
    const bridgeUrl = printer.bridgeUrl?.trim();
    if (!bridgeUrl) {
      throw new Error(`Print Bridge printer "${printer.name}" requires a local bridge endpoint URL.`);
    }
    const urlCheck = isAllowedPrintBridgeUrl(bridgeUrl);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error || 'Invalid print bridge URL.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const resp = await fetch(bridgeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          printerName: printer.name,
          paperWidth: printer.paperWidth,
          copies: Math.max(1, printer.copies || 1),
          jobLabel,
          escposBase64,
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`Bridge returned HTTP ${resp.status}`);
      }
      return { delivery: 'print_bridge', escposBase64 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bridge connection failed';
      throw new Error(
        `Local print bridge at ${bridgeUrl} is unreachable for "${printer.name}": ${msg}`
      );
    } finally {
      clearTimeout(timer);
    }
  }

  // 'browser_direct' or 'usb' (configured without bridge): direct silent browser print trigger
  return { delivery: 'browser_direct', escposBase64 };
}

export async function testPrinterConnectivity(printer: PrinterConfig): Promise<{
  ok: boolean;
  delivery: PrinterConfig['connectionType'];
  message: string;
}> {
  const testPayload = Buffer.concat([
    CMD.INIT,
    CMD.ALIGN_CENTER,
    CMD.BOLD_ON,
    textLine(`TEST PRINT OK - ${printer.name}`),
    CMD.BOLD_OFF,
    textLine(`${printer.paperWidth}mm | ${new Date().toLocaleString('en-PK')}`),
    Buffer.from([LF, LF]),
    CMD.CUT_PARTIAL,
  ]);

  const result = await dispatchDirectPrint({
    printer,
    payload: testPayload,
    jobLabel: 'connectivity test',
  });

  if (result.delivery === 'network') {
    return {
      ok: true,
      delivery: 'network',
      message: `Connected & sent ESC/POS test slip to ${printer.ipAddress}:${printer.port || 9100}.`,
    };
  }
  if (result.delivery === 'print_bridge') {
    return {
      ok: true,
      delivery: 'print_bridge',
      message: `Connected & dispatched ESC/POS test slip to bridge ${printer.bridgeUrl}.`,
    };
  }
  return {
    ok: true,
    delivery: 'browser_direct',
    message: `Printer "${printer.name}" is online and ready for 1-click direct browser/OS printing.`,
  };
}
