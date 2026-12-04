import { NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/db";
import { expenses } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { isValidISODate, round2, todayISO } from "@/lib/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CATEGORIES = [
  "Software",
  "Hardware",
  "Office",
  "Marketing",
  "Travel",
  "Contractors",
  "Education",
  "Other",
];

/** GET /api/expenses */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = getDb()
    .select()
    .from(expenses)
    .where(eq(expenses.userId, user.id))
    .all()
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return NextResponse.json({ expenses: rows });
}

/** POST /api/expenses */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const amount = typeof body.amount === "number" || typeof body.amount === "string" ? Number(body.amount) : NaN;
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(round2(amount)) || round2(amount) <= 0) {
    return NextResponse.json({ error: "Enter a valid amount" }, { status: 400 });
  }
  if (body.date !== undefined && !isValidISODate(body.date)) {
    return NextResponse.json({ error: "Enter a valid date (YYYY-MM-DD)" }, { status: 400 });
  }
  const date = isValidISODate(body.date) ? body.date : todayISO();
  const category =
    typeof body.category === "string" && CATEGORIES.includes(body.category)
      ? body.category
      : "Other";

  const expense = getDb()
      .insert(expenses)
    .values({
      userId: user.id,
      category,
      amount: round2(amount),
      date,
      note: typeof body.note === "string" ? body.note.trim() : "",
    })
    .returning().get();

  return NextResponse.json({ expense });
}

/** DELETE /api/expenses?id=123 */
export async function DELETE(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Missing expense id" }, { status: 400 });
  }
  const db = getDb();
  const existing = db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.userId, user.id)))
    .get();
  if (!existing) return NextResponse.json({ error: "Expense not found" }, { status: 404 });

  db.delete(expenses).where(eq(expenses.id, id)).run();
  return NextResponse.json({ ok: true });
}
