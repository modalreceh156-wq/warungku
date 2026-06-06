/**
 * Bluetooth Thermal Printer — ESC/POS
 * Supports 58mm and 80mm thermal printers
 */

// ESC/POS commands
const ESC = 0x1b;
const GS = 0x1d;
const NEWLINE = 0x0a;

const CMD_INIT = new Uint8Array([ESC, 0x40]); // Initialize printer
const CMD_CENTER = new Uint8Array([ESC, 0x61, 0x01]); // Center align
const CMD_LEFT = new Uint8Array([ESC, 0x61, 0x00]); // Left align
const CMD_RIGHT = new Uint8Array([ESC, 0x61, 0x02]); // Right align
const CMD_BOLD_ON = new Uint8Array([ESC, 0x45, 0x01]); // Bold on
const CMD_BOLD_OFF = new Uint8Array([ESC, 0x45, 0x00]); // Bold off
const CMD_NORMAL = new Uint8Array([ESC, 0x21, 0x00]); // Normal size
const CMD_DOUBLE = new Uint8Array([ESC, 0x21, 0x30]); // Double width+height
const CMD_SMALL = new Uint8Array([ESC, 0x21, 0x01]); // Small text
const CMD_CUT = new Uint8Array([GS, 0x56, 0x00]); // Full cut
const CMD_PARTIAL_CUT = new Uint8Array([GS, 0x56, 0x01]); // Partial cut
const CMD_FEED_3 = new Uint8Array([ESC, 0x64, 0x03]); // Feed 3 lines

// Character encoding for Indonesian
function encodeText(text: string): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(text);
}

// Create a line of dashes
function dashLine(width: number = 32): string {
  return "─".repeat(width);
}

// Pad text to fit receipt width
function padLine(left: string, right: string, width: number = 32): string {
  const spaces = width - left.length - right.length;
  return left + " ".repeat(Math.max(1, spaces)) + right;
}

interface ReceiptData {
  storeName: string;
  storeAddress?: string;
  storePhone?: string;
  items: Array<{ name: string; qty: number; price: number; subtotal: number }>;
  total: number;
  paymentMethod: string;
  uangDiterima?: number;
  kembalian?: number;
  time: string;
  kasirName?: string;
}

// Build ESC/POS receipt
function buildReceipt(data: ReceiptData, width: number = 32): Uint8Array {
  const parts: Uint8Array[] = [];

  // Initialize
  parts.push(CMD_INIT);

  // Store name (centered, bold, double)
  parts.push(CMD_CENTER);
  parts.push(CMD_BOLD_ON);
  parts.push(CMD_DOUBLE);
  parts.push(encodeText(data.storeName.toUpperCase() + "\n"));
  parts.push(CMD_NORMAL);
  parts.push(CMD_BOLD_OFF);

  // Store info
  if (data.storeAddress) {
    parts.push(CMD_CENTER);
    parts.push(CMD_SMALL);
    parts.push(encodeText(data.storeAddress + "\n"));
  }
  if (data.storePhone) {
    parts.push(CMD_CENTER);
    parts.push(encodeText("Telp: " + data.storePhone + "\n"));
  }
  parts.push(CMD_NORMAL);

  // Dashes
  parts.push(CMD_CENTER);
  parts.push(encodeText(dashLine(width) + "\n"));

  // Date/time
  parts.push(CMD_LEFT);
  parts.push(CMD_SMALL);
  parts.push(encodeText(data.time + "\n"));
  if (data.kasirName) {
    parts.push(encodeText("Kasir: " + data.kasirName + "\n"));
  }
  parts.push(CMD_NORMAL);

  // Dashes
  parts.push(encodeText(dashLine(width) + "\n"));

  // Items
  for (const item of data.items) {
    parts.push(CMD_LEFT);
    // Item name
    parts.push(encodeText(item.name + "\n"));
    // Qty x Price ... Subtotal
    const left = `  ${item.qty}x ${formatNum(item.price)}`;
    const right = formatNum(item.subtotal);
    parts.push(encodeText(padLine(left, right, width) + "\n"));
  }

  // Dashes
  parts.push(encodeText(dashLine(width) + "\n"));

  // Total
  parts.push(CMD_BOLD_ON);
  parts.push(CMD_DOUBLE);
  parts.push(encodeText(padLine("TOTAL", formatNum(data.total), width) + "\n"));
  parts.push(CMD_NORMAL);
  parts.push(CMD_BOLD_OFF);

  // Payment method
  const methodLabel = data.paymentMethod === "tunai" ? "Tunai" : data.paymentMethod === "qr" ? "QRIS" : "Transfer";
  parts.push(encodeText(padLine("Bayar", methodLabel, width) + "\n"));

  // Cash details
  if (data.paymentMethod === "tunai" && data.uangDiterima) {
    parts.push(encodeText(padLine("Uang Diterima", formatNum(data.uangDiterima), width) + "\n"));
    parts.push(CMD_BOLD_ON);
    parts.push(encodeText(padLine("Kembalian", formatNum(data.kembalian || 0), width) + "\n"));
    parts.push(CMD_BOLD_OFF);
  }

  // Dashes
  parts.push(encodeText(dashLine(width) + "\n"));

  // Footer
  parts.push(CMD_CENTER);
  parts.push(encodeText("Terima kasih! 🙏\n"));
  parts.push(encodeText("Sampai jumpa lagi\n\n"));

  // Feed and cut
  parts.push(CMD_FEED_3);
  parts.push(CMD_PARTIAL_CUT);

  // Concatenate all parts
  const totalLength = parts.reduce((sum, p) => sum + p.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function formatNum(n: number): string {
  return "Rp " + n.toLocaleString("id-ID");
}

// Bluetooth printer connection
let printerCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;

export async function isBluetoothAvailable(): Promise<boolean> {
  if (!navigator.bluetooth) return false;
  try {
    return await navigator.bluetooth.getAvailability();
  } catch {
    return false;
  }
}

export async function connectPrinter(): Promise<boolean> {
  try {
    const device = await navigator.bluetooth!.requestDevice({
      acceptAllDevices: true,
      optionalServices: ["000018f0-0000-1000-8000-00805f9b34fb", "e7810a71-73ae-499d-8c15-faa9aef0c3f2"],
    });

    const server = await device.gatt?.connect();
    if (!server) return false;

    // Try common thermal printer service UUIDs
    const serviceUUIDs = [
      "000018f0-0000-1000-8000-00805f9b34fb",
      "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
    ];

    for (const uuid of serviceUUIDs) {
      try {
        const service = await server.getPrimaryService(uuid);
        const chars = await service.getCharacteristics();
        for (const char of chars) {
          if (char.properties.write || char.properties.writeWithoutResponse) {
            printerCharacteristic = char;
            console.log("Printer connected:", device.name);
            return true;
          }
        }
      } catch {
        continue;
      }
    }

    // Fallback: try all services
    const services = await server.getPrimaryServices();
    for (const service of services) {
      try {
        const chars = await service.getCharacteristics();
        for (const char of chars) {
          if (char.properties.write || char.properties.writeWithoutResponse) {
            printerCharacteristic = char;
            console.log("Printer connected:", device.name);
            return true;
          }
        }
      } catch {
        continue;
      }
    }

    return false;
  } catch (e) {
    console.error("Bluetooth connection failed:", e);
    return false;
  }
}

export function disconnectPrinter() {
  printerCharacteristic = null;
}

export function isPrinterConnected(): boolean {
  return printerCharacteristic !== null;
}

export async function printReceipt(data: ReceiptData): Promise<boolean> {
  if (!printerCharacteristic) {
    const connected = await connectPrinter();
    if (!connected) return false;
  }

  try {
    const receipt = buildReceipt(data);

    // Send in chunks (BLE has MTU limit ~20 bytes)
    const CHUNK_SIZE = 20;
    for (let i = 0; i < receipt.length; i += CHUNK_SIZE) {
      const chunk = receipt.slice(i, i + CHUNK_SIZE);
      await printerCharacteristic!.writeValue(chunk);
      // Small delay between chunks
      await new Promise(resolve => setTimeout(resolve, 20));
    }

    return true;
  } catch (e) {
    console.error("Print failed:", e);
    printerCharacteristic = null;
    return false;
  }
}

// Also support Web Serial API (USB thermal printer)
let serialPort: SerialPort | null = null;

export async function isSerialAvailable(): Promise<boolean> {
  return "serial" in navigator;
}

export async function connectSerialPrinter(): Promise<boolean> {
  try {
    const port = await navigator.serial!.requestPort();
    await port.open({ baudRate: 9600 });
    serialPort = port;
    console.log("Serial printer connected");
    return true;
  } catch (e) {
    console.error("Serial connection failed:", e);
    return false;
  }
}

export async function printReceiptSerial(data: ReceiptData): Promise<boolean> {
  if (!serialPort) {
    const connected = await connectSerialPrinter();
    if (!connected) return false;
  }

  try {
    const receipt = buildReceipt(data);
    const writer = serialPort!.writable!.getWriter();
    await writer.write(receipt);
    writer.releaseLock();
    return true;
  } catch (e) {
    console.error("Serial print failed:", e);
    serialPort = null;
    return false;
  }
}
