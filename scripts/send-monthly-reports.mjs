import admin from "firebase-admin";
import Holidays from "date-holidays";
import ExcelJS from "exceljs";
import nodemailer from "nodemailer";
import { pathToFileURL } from "node:url";

const ZONE = "Europe/Madrid";
const DATABASE_URL = "https://partes-trabajo-erdella-default-rtdb.europe-west1.firebasedatabase.app";

function dateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
}
function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export function secondWorkingDay(year, month) {
  const holidays = new Holidays("ES", "PV");
  const extras = new Set((process.env.ADDITIONAL_HOLIDAYS || "").split(",").map(value => value.trim()).filter(Boolean));
  const valid = [];
  for (let day = 1; day <= 12 && valid.length < 2; day++) {
    const iso = isoDate(year, month, day);
    const atNoon = new Date(`${iso}T12:00:00+01:00`);
    const sunday = atNoon.getUTCDay() === 0;
    if (!sunday && !holidays.isHoliday(atNoon) && !extras.has(iso)) valid.push(iso);
  }
  if (valid.length < 2) throw new Error("No se pudo calcular el segundo día laborable.");
  return valid[1];
}
export function previousMonth(year, month) {
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
function safeName(value) {
  return String(value || "dispositivo").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "dispositivo";
}
function taskLabel(item) {
  return item.task === "Otros" ? (item.taskOther || "Otros") : (item.task || item.route || "");
}
function minutesBetween(start, end) {
  if (!start || !end) return "";
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let minutes = (eh * 60 + em) - (sh * 60 + sm);
  if (minutes < 0) minutes += 24 * 60;
  return minutes;
}
function serviceDistance(service) {
  return Number(service.endKm || 0) - Number(service.startKm || 0);
}
export async function workbookBuffer(records) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Partes de trabajo Erdella Logística";
  const sheet = workbook.addWorksheet("Partes de trabajo", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    ["FECHA", "date", 13], ["TRABAJADOR", "worker", 34], ["LÍNEA", "line", 10],
    ["MATRÍCULA", "vehicle", 18], ["TAREA", "task", 24], ["HORA INICIO", "startTime", 14],
    ["HORA FIN", "endTime", 14], ["DURACIÓN (MIN)", "duration", 16], ["KM INICIALES", "startKm", 16],
    ["KM FINALES", "endKm", 16], ["KM REALIZADOS", "distance", 16], ["OBSERVACIONES", "notes", 34]
  ].map(([header, key, width]) => ({ header, key, width }));
  sheet.getRow(1).font = { bold: true, color: { argb: "FF111827" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF200" } };
  sheet.getRow(1).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  sheet.autoFilter = "A1:L1";

  for (const record of records) {
    const services = record.task === "Varios" && Array.isArray(record.services) && record.services.length
      ? record.services : [record];
    const totalKm = services.reduce((sum, service) => sum + serviceDistance(service), 0);
    sheet.addRow({
      date: record.date, worker: record.worker, line: "RESUMEN", vehicle: "", task: taskLabel(record),
      startTime: record.startTime, endTime: record.endTime, duration: minutesBetween(record.startTime, record.endTime),
      startKm: "", endKm: "", distance: totalKm, notes: record.notes || ""
    });
    services.forEach((service, index) => sheet.addRow({
      date: record.date, worker: record.worker, line: index + 1, vehicle: service.vehicle || "", task: taskLabel(service),
      startTime: service.startTime, endTime: service.endTime, duration: minutesBetween(service.startTime, service.endTime),
      startKm: service.startKm, endKm: service.endKm, distance: serviceDistance(service), notes: ""
    }));
  }
  return workbook.xlsx.writeBuffer();
}

async function main() {
  const test = process.env.TEST_MAIL === "true";
  const required = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "MAIL_TO"];
  if (!test) required.push("FIREBASE_SERVICE_ACCOUNT");
  for (const name of required) if (!process.env[name]) throw new Error(`Falta el secreto ${name}.`);
  const now = dateParts();
  const today = `${now.year}-${now.month}-${now.day}`;
  const scheduledDay = secondWorkingDay(Number(now.year), Number(now.month));
  const forced = process.env.FORCE_SEND === "true";
  if (!test && !forced && today !== scheduledDay) {
    console.log(`Hoy ${today} no es el día de envío (${scheduledDay}).`);
    return;
  }

  const period = previousMonth(Number(now.year), Number(now.month));
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: Number(process.env.SMTP_PORT || 465) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
  });
  await transport.verify();
  if (test) {
    const info = await transport.sendMail({
      from: process.env.MAIL_FROM, to: process.env.MAIL_TO,
      subject: "PRUEBA · Informe mensual de Erdella Logística",
      text: "Prueba de entrega. El Excel adjunto está vacío y no contiene datos reales.",
      attachments: [{ filename: "PRUEBA_logistica.xlsx", content: await workbookBuffer([]) }]
    });
    if (!info.accepted?.length) throw new Error("El servidor de correo no aceptó el mensaje de prueba.");
    console.log("El servidor de correo aceptó el mensaje de prueba.");
    return;
  }
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(serviceAccount), databaseURL: DATABASE_URL });
  const database = admin.database();
  const snapshot = await database.ref("logisticaDevices").once("value");
  const devices = snapshot.val() || {};

  let sent = 0;
  for (const [uid, device] of Object.entries(devices)) {
    const markerRef = database.ref(`monthlyExportsLogistica/${period}/${uid}`);
    if (!forced && (await markerRef.once("value")).exists()) continue;
    const records = Object.values(device.records || {})
      .filter(record => String(record.date || "").startsWith(period))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.startTime).localeCompare(String(b.startTime)));
    if (!records.length) continue;
    const workers = [...new Set(records.map(record => record.worker).filter(Boolean))];
    const deviceName = device.metadata?.name || workers.join(", ") || uid.slice(0, 8);
    const fileName = `partes_${period}_${safeName(deviceName)}.xlsx`;
    const content = await workbookBuffer(records);
    const info = await transport.sendMail({
      from: process.env.MAIL_FROM,
      to: process.env.MAIL_TO,
      subject: `Partes ${period} · ${deviceName}`,
      text: `Se adjunta el Excel completo de ${period} correspondiente al dispositivo de ${deviceName}.\n\nRegistros incluidos: ${records.length}.`,
      attachments: [{ filename: fileName, content }]
    });
    await markerRef.set({ sentAt: admin.database.ServerValue.TIMESTAMP, records: records.length, messageId: info.messageId || "" });
    sent++;
  }
  console.log(`Envíos completados: ${sent}. Periodo: ${period}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
