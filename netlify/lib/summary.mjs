import { CHOICES, LOCATIONS } from "./options.mjs";

export function cleanRecords(records) {
  return (Array.isArray(records) ? records : []).filter(
    (record) => record && typeof record === "object" && typeof record.id === "string" && Array.isArray(record.choices)
  );
}

export function sortNewest(records) {
  return records.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function summarize(records) {
  const cleaned = sortNewest(cleanRecords(records));
  const choiceRows = CHOICES.map((label) => ({
    label,
    count: 0,
    byLocation: Object.fromEntries(LOCATIONS.map((location) => [location, 0])),
  }));
  const byLabel = Object.fromEntries(choiceRows.map((row) => [row.label, row]));
  const locationRows = LOCATIONS.map((label) => ({ label, count: 0 }));
  const byLocation = Object.fromEntries(locationRows.map((row) => [row.label, row]));
  const writeIns = [];

  for (const record of cleaned) {
    const location = LOCATIONS.includes(record.location) ? record.location : "";
    if (location) byLocation[location].count += 1;
    for (const choice of record.choices) {
      const row = byLabel[choice];
      if (!row) continue;
      row.count += 1;
      if (location) row.byLocation[location] += 1;
    }
    const somethingElse = typeof record.somethingElse === "string" ? record.somethingElse : "";
    const oneThing = typeof record.oneThing === "string" ? record.oneThing : "";
    if (somethingElse || oneThing) {
      writeIns.push({
        id: record.id,
        createdAt: record.createdAt || "",
        location,
        somethingElse,
        oneThing,
      });
    }
  }

  return {
    total: cleaned.length,
    choices: choiceRows,
    locations: locationRows,
    writeIns,
  };
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(records) {
  const rows = sortNewest(cleanRecords(records));
  const header = ["id", "created_at", "location", "choice_1", "choice_2", "something_else", "one_thing"];
  const lines = [header.join(",")];
  for (const record of rows) {
    lines.push(
      [
        record.id,
        record.createdAt || "",
        record.location || "",
        record.choices[0] || "",
        record.choices[1] || "",
        record.somethingElse || "",
        record.oneThing || "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
