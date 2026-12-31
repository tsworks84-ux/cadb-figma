import { prisma } from "@cadb/db";
import { google } from "googleapis";

/**
 * Mirrors a private Loop task (a personal to-do) into its owner's Google
 * Calendar, with the chosen reminder. Moved here from the old todos route.
 * Every call is best-effort: a calendar problem never fails the task save.
 */

function makeOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

async function getAuthedClient(employeeId: string) {
  const conn = await prisma.googleCalendarConnection.findUnique({ where: { employeeId } });
  if (!conn) return null;
  const oauth2Client = makeOAuthClient();
  oauth2Client.setCredentials({
    access_token: conn.accessToken,
    refresh_token: conn.refreshToken,
    expiry_date: conn.expiresAt.getTime(),
  });
  return oauth2Client;
}

export function computeReminderAt(dueDate: Date, reminderType: string, customReminderAt?: Date): Date | null {
  if (reminderType === "NONE") return null;
  if (reminderType === "ON_DUE_DATE") return dueDate;
  if (reminderType === "THIRTY_MIN_BEFORE") return new Date(dueDate.getTime() - 30 * 60 * 1000);
  if (reminderType === "ONE_HOUR_BEFORE") return new Date(dueDate.getTime() - 60 * 60 * 1000);
  if (reminderType === "THREE_HOURS_BEFORE") return new Date(dueDate.getTime() - 3 * 60 * 60 * 1000);
  if (reminderType === "ONE_DAY_BEFORE") return new Date(dueDate.getTime() - 24 * 60 * 60 * 1000);
  if (reminderType === "TWO_DAYS_BEFORE") return new Date(dueDate.getTime() - 2 * 24 * 60 * 60 * 1000);
  if (reminderType === "ONE_WEEK_BEFORE") return new Date(dueDate.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (reminderType === "CUSTOM" && customReminderAt) return customReminderAt;
  return null;
}

export async function syncToGoogleCalendar(
  employeeId: string,
  todo: { id: string; title: string; description?: string | null; dueDate: Date; reminderAt: Date | null; googleEventId?: string | null }
): Promise<string | null> {
  const auth = await getAuthedClient(employeeId);
  if (!auth) return null;

  const calendar = google.calendar({ version: "v3", auth });
  const conn = await prisma.googleCalendarConnection.findUnique({ where: { employeeId } });
  const calendarId = conn?.calendarId ?? "primary";

  const reminderMinutes = todo.reminderAt && todo.dueDate
    ? Math.max(0, Math.round((todo.dueDate.getTime() - todo.reminderAt.getTime()) / 60000))
    : 0;

  const eventBody = {
    summary: todo.title,
    description: todo.description ?? undefined,
    start: { dateTime: todo.dueDate.toISOString() },
    end: { dateTime: new Date(todo.dueDate.getTime() + 30 * 60000).toISOString() },
    reminders: reminderMinutes > 0
      ? { useDefault: false, overrides: [{ method: "popup", minutes: reminderMinutes }, { method: "email", minutes: reminderMinutes }] }
      : { useDefault: false, overrides: [] },
  };

  try {
    if (todo.googleEventId) {
      const res = await calendar.events.update({ calendarId, eventId: todo.googleEventId, requestBody: eventBody });
      return res.data.id ?? null;
    } else {
      const res = await calendar.events.insert({ calendarId, requestBody: eventBody });
      return res.data.id ?? null;
    }
  } catch {
    return null;
  }
}

export async function deleteFromGoogleCalendar(employeeId: string, googleEventId: string): Promise<void> {
  const auth = await getAuthedClient(employeeId);
  if (!auth) return;
  const calendar = google.calendar({ version: "v3", auth });
  const conn = await prisma.googleCalendarConnection.findUnique({ where: { employeeId } });
  const calendarId = conn?.calendarId ?? "primary";
  try {
    await calendar.events.delete({ calendarId, eventId: googleEventId });
  } catch { /* ignore */ }
}

export const REMINDER_TYPES = ["NONE", "ON_DUE_DATE", "THIRTY_MIN_BEFORE", "ONE_HOUR_BEFORE", "THREE_HOURS_BEFORE", "ONE_DAY_BEFORE", "TWO_DAYS_BEFORE", "ONE_WEEK_BEFORE", "CUSTOM"] as const;
