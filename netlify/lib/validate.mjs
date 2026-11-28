import {
  CHOICES,
  LOCATIONS,
  MAX_CHOICES,
  MAX_ONE_THING,
  MAX_SOMETHING_ELSE,
  SOMETHING_ELSE,
} from "./options.mjs";

function asString(value) {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  return value;
}

function cleanLine(value, max) {
  const text = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { text, tooLong: text.length > max };
}

function cleanNote(value, max) {
  const text = value
    .replace(/\r\n/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, tooLong: text.length > max };
}

export function validateSubmission(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "check your answers and try again." };
  }

  const rawChoices = input.choices;
  if (!Array.isArray(rawChoices) || rawChoices.length > MAX_CHOICES) {
    return { ok: false, error: "pick 1 or 2 things that would make Drip better." };
  }

  const picked = new Set();
  for (const item of rawChoices) {
    if (typeof item !== "string" || !CHOICES.includes(item.trim())) {
      return { ok: false, error: "pick 1 or 2 things that would make Drip better." };
    }
    picked.add(item.trim());
  }

  const choices = CHOICES.filter((choice) => picked.has(choice));
  if (choices.length < 1 || choices.length > MAX_CHOICES) {
    return { ok: false, error: "pick 1 or 2 things that would make Drip better." };
  }

  let somethingElse = "";
  if (choices.includes(SOMETHING_ELSE)) {
    const raw = asString(input.somethingElse);
    if (raw == null || raw.length > 2000) {
      return { ok: false, error: "tell us a bit about something else." };
    }
    const cleaned = cleanLine(raw, MAX_SOMETHING_ELSE);
    if (cleaned.tooLong) return { ok: false, error: "that note is a little long." };
    if (!cleaned.text) return { ok: false, error: "tell us a bit about something else." };
    somethingElse = cleaned.text;
  }

  const locationRaw = asString(input.location);
  const location = locationRaw == null ? "" : locationRaw.trim();
  if (!LOCATIONS.includes(location)) {
    return { ok: false, error: "choose the Drip you go to most." };
  }

  const noteRaw = asString(input.oneThing);
  if (noteRaw == null || noteRaw.length > 4000) {
    return { ok: false, error: "that note is a little long." };
  }
  const note = cleanNote(noteRaw, MAX_ONE_THING);
  if (note.tooLong) return { ok: false, error: "that note is a little long." };

  return {
    ok: true,
    value: {
      choices,
      somethingElse,
      location,
      oneThing: note.text,
    },
  };
}
