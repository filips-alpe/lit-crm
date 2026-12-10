import { Prisma } from '../../../../generated/prisma/client';
import { prisma } from '$lib/prisma';
import { recordVersion } from '$lib/recordMerge';
import { amountRelation } from '$lib/server/db/amounts';
import type { CalendarEvent, CalendarQuery } from '$lib/records/calendar';

/** Most events one window returns, so a crowded range cannot flood the page. */
export const CALENDAR_EVENT_CAP = 2000;

interface Row {
  id: string;
  title: string | null;
  code: string;
  start: Date;
  end: Date | null;
  allDay: boolean | null;
  assigneeId: string | null;
  updatedAt: Date;
  typeColor: string;
  projectColor: string | null;
  canWrite: boolean;
}

/**
 * The calendar's events (LIT-30): ACTIVE records of non-system types with `start` set, that
 * overlap `[start, end)`, optionally of one assignee. One query under the session's RLS, so a
 * record the acting user cannot read is never returned; `editable` is the view's `canWrite`.
 * Colour is the first linked project's (by code), else the type's.
 */
export async function listCalendarEvents(query: CalendarQuery): Promise<CalendarEvent[]> {
  const assignee =
    query.assigneeId === undefined
      ? Prisma.empty
      : Prisma.sql`AND r."assigneeId" = ${query.assigneeId}`;
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT r."id", r."title", t."code", r."start", r."end", r."allDay", r."assigneeId",
           r."updatedAt", t."color" AS "typeColor", p."color" AS "projectColor", a."canWrite"
    FROM "lit_record" r
    JOIN "lit_type" t ON t."id" = r."typeId"
    JOIN ${amountRelation()} a ON a."recordId" = r."id"
    LEFT JOIN LATERAL (
      SELECT pr."color" FROM "lit_project_record" pj
      JOIN "lit_project" pr ON pr."id" = pj."projectId"
      WHERE pj."recordId" = r."id"
      ORDER BY pr."code" COLLATE "C" ASC LIMIT 1
    ) p ON true
    WHERE r."status" = 'ACTIVE' AND NOT t."system" AND r."start" IS NOT NULL
      AND r."start" < ${query.end} AND COALESCE(r."end", r."start") >= ${query.start}
      ${assignee}
    ORDER BY r."start" ASC, r."id" COLLATE "C" ASC
    LIMIT ${CALENDAR_EVENT_CAP}`;
  return rows.map((r) => ({
    id: r.id,
    title: r.title?.trim() || r.code,
    start: r.start.toISOString(),
    end: r.end ? r.end.toISOString() : null,
    allDay: r.allDay === true,
    assigneeId: r.assigneeId,
    color: r.projectColor ?? r.typeColor,
    editable: r.canWrite,
    version: recordVersion(r.updatedAt),
  }));
}
