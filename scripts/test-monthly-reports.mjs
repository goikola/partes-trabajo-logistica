import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { previousMonth, secondWorkingDay, workbookBuffer } from "./send-monthly-reports.mjs";

assert.equal(previousMonth(2026, 1), "2025-12");
assert.equal(previousMonth(2026, 11), "2026-10");
assert.match(secondWorkingDay(2026, 11), /^2026-11-0[2-9]$/);

const sample = [{
  id: "test-1", date: "2026-10-03", worker: "PRUEBA", vehicle: "1234ABC", task: "Eroski",
  startTime: "08:00", endTime: "10:30", startKm: 100, endKm: 145, notes: "Correcto"
}, {
  id: "test-2", date: "2026-10-04", worker: "PRUEBA", vehicle: "", task: "Varios",
  startTime: "07:00", endTime: "14:00", notes: "Dos tareas", services: [
    { vehicle: "1234ABC", task: "STEF", startTime: "07:00", endTime: "09:00", startKm: 145, endKm: 180 },
    { vehicle: "5678DEF", task: "Otros", taskOther: "Taller", startTime: "10:00", endTime: "14:00", startKm: 200, endKm: 260 }
  ]
}];
const buffer = await workbookBuffer(sample);
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(buffer);
const sheet = workbook.getWorksheet("Partes de trabajo");
assert.equal(sheet.getCell("H1").value, "DURACIÓN");
assert.equal(sheet.getCell("H2").numFmt, '[<0.416666666666666]"00"[h]:mm;[<4.16666666666666]"0"[h]:mm;[h]:mm');
assert.equal(sheet.getCell("H2").value.getTime() - Date.UTC(1899, 11, 30), 150 * 60_000);
assert.equal(sheet.rowCount, 6);
assert.equal(sheet.getCell("K2").value, 45);
assert.equal(sheet.getCell("K4").value, 95);
assert.equal(sheet.getCell("E6").value, "Taller");
console.log("Informe mensual comprobado correctamente.");
