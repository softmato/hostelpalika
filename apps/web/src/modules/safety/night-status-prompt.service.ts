import type { Types } from "mongoose";

import { signPurposeToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { createInAppNotification } from "@/modules/notifications/notification.service";
import { sendPushToUsers } from "@/modules/notifications/push.service";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";
import { NightStatusModel } from "@hostel/db/models/NightStatus";
import { NightStatusPromptModel } from "@hostel/db/models/NightStatusPrompt";
import { ResidentModel } from "@hostel/db/models/Resident";
import {
  DEFAULT_PROMPT_TIME,
  formatPromptTime,
  nightEndsAt,
  nightKey,
  parsePromptTime,
  promptRound,
} from "@hostel/shared/night/night-window";

/**
 * "Are you in the hostel tonight?" — the notification the whole feature is for.
 *
 * ## The gap this closes
 *
 * Every piece of the night status existed except the part where anybody is
 * asked. A resident had to remember on their own, open the app, find the screen
 * and tap — so the warden's board filled up with `NOT_VERIFIED` every evening
 * and the round got done by knocking on doors, which is the job the product was
 * sold as removing. One notification at the hostel's own hour is the entire
 * difference between a feature and a screen nobody visits.
 *
 * ## It is answered **from the notification**, and that is the design
 *
 * The push carries a `categoryId`, so the handset draws the app's registered
 * action buttons under it: `Inside`, `At home`, `Outside…`. The first two are
 * one tap. The third opens the notification's own inline text field — the same
 * control WhatsApp's reply button uses — and the answer posts from a background
 * handler with the app never coming to the foreground.
 *
 * That is why this job's message is written the way it is: it is not a nudge
 * towards a screen, it is the question itself, and the buttons are the answer.
 * A build too old to know the category still gets a notification that opens the
 * night-status screen on tap, which is exactly what it did before.
 *
 * ## Why it is a cron and not a timer
 *
 * There is no process to hold a timer in — the web app is serverless and the
 * hour is a per-hostel value a warden can change at any moment. So the only
 * durable schedule is "look at every hostel's clock, often", on the external
 * scheduler with everything else (`docs/CRON.md`). Same shape, same reasoning,
 * as `meal-call-reminder.service.ts`, which this deliberately mirrors.
 *
 * That cadence is why the question is "which round of asking is this?"
 * ({@link promptRound}) rather than "is it exactly 20:00", and why each round is
 * claimed in `NightStatusPrompt` before it goes out. See that model for the
 * failure it prevents.
 *
 * ## Asked again until answered
 *
 * Whoever has not answered is asked again every `repeatEveryMinutes` (30 by
 * default) until five hours after the hostel's hour or 01:00, whichever comes
 * first. Each round replaces the unanswered notification on Android rather than
 * stacking a second one under it — same tag in `modules/hostelhub-night-prompt`,
 * same identifier in the JavaScript path. Only the first round writes a bell
 * row; a bell holding ten copies of one question is the bell nobody opens.
 *
 * ## Who is skipped, and why each one
 *
 * - **A hostel with the prompt off.** It defaults off and stays off until a
 *   warden turns it on. Notifying a hostel's residents at 8pm on the strength of
 *   a default is how an app gets uninstalled.
 * - **A hostel whose prompt time is unreadable or out of range.** Skipped, never
 *   sent at some substituted hour — see `parsePromptTime`.
 * - **A resident who has already answered tonight.** The point is to ask people
 *   who have not answered. Asking someone who told you an hour ago is the fastest
 *   way to teach them the notification is not worth reading.
 * - **A resident with no user account.** Nothing to send to. A resident row can
 *   exist before its account does.
 * - **A resident who is not `ACTIVE`.** Somebody who has moved out is not
 *   answering a roll call, and somebody still `PENDING` has not moved in.
 */

/** What one run did, for the cron route to return and a human to read. */
export type NightStatusPromptResult = {
  /** Hostels whose hour fell in this run's window, before any filtering. */
  due: number;
  /** Hostels skipped: nobody to ask, or another run already claimed the night. */
  skipped: number;
  /** Hostels actually prompted. */
  sent: number;
  /** Residents the prompt reached, across every hostel in this run. */
  residents: number;
};

type SettingsRecord = {
  attendance?: {
    nightStatus?: {
      promptEnabled?: boolean;
      promptTime?: string;
      repeatEveryMinutes?: number;
    };
  };
  hostelId: Types.ObjectId;
};

type HostelRecord = { _id: Types.ObjectId };

type ResidentRecord = {
  _id: Types.ObjectId;
  hostelId: Types.ObjectId;
  userId?: Types.ObjectId;
};

export type PromptCandidate = {
  hostelId: Types.ObjectId;
  /**
   * `PROMPT` is round 0, at the hostel's own hour. `REMINDER` is every round
   * after it, for whoever still has not answered.
   */
  kind: "PROMPT" | "REMINDER";
  /** Which round of tonight's asking this is; see `promptRound`. */
  round: number;
  /** The hostel's own setting, quoted back in the message. */
  promptTime: string;
};

/**
 * The hostels whose prompt hour fell in this run's window.
 *
 * Pure but for the settings rows it is handed, so the part with a timezone and
 * an off-by-one in it is testable without a database — the same split
 * `dueMeals` uses, and for the same reason.
 */
export function duePrompts(
  settings: SettingsRecord[],
  now: Date = new Date(),
): PromptCandidate[] {
  const candidates: PromptCandidate[] = [];

  for (const row of settings) {
    const config = row.attendance?.nightStatus;

    /*
     * `false` only, not falsy.
     *
     * The prompt is on by default, so **absence has to mean on**. A hostel that
     * has never opened its settings has no `nightStatus` object at all, and one
     * that saved settings before this field existed has the object without the
     * key — under a truthiness test both of those read as "off", which would
     * have made "on by default" reach precisely nobody who was already a
     * customer. Only an explicit `false`, written by somebody turning the
     * switch off, stops the prompt.
     */
    if (config?.promptEnabled === false) {
      continue;
    }

    /*
     * An empty stored value means "never edited", which is the default hour
     * rather than no hour — the schema default only applies to documents
     * written after the field existed, and a hostel that enabled the prompt on
     * an older settings row would otherwise be silently skipped forever.
     */
    const promptTime = config?.promptTime?.trim() || DEFAULT_PROMPT_TIME;

    if (parsePromptTime(promptTime) === null) {
      continue;
    }

    const round = promptRound(promptTime, config?.repeatEveryMinutes, now);

    if (round !== null) {
      candidates.push({
        hostelId: row.hostelId,
        kind: round === 0 ? "PROMPT" : "REMINDER",
        promptTime,
        round,
      });
    }
  }

  return candidates;
}

/**
 * What the notification says.
 *
 * Kept short on purpose. The buttons are the content; the body's only job is to
 * be legible in a collapsed notification on a locked screen, where Android
 * gives it one line. "Tap Inside or Outside" is deliberately **not** in it —
 * naming the buttons in the text is how a message reads as broken on the build
 * where the buttons did not render.
 */
export function promptMessage(promptTime: string, kind: "PROMPT" | "REMINDER" = "PROMPT") {
  const minute = parsePromptTime(promptTime);
  const at = minute === null ? promptTime : formatPromptTime(minute);

  /*
   * The chase says it is a chase. A second notification with the same words as
   * the first reads as a bug, and a resident who thinks the app is repeating
   * itself stops reading both.
   */
  return kind === "REMINDER"
    ? {
        body: `You have not told your hostel where you are tonight. Answer here — you do not need to open the app.`,
        title: "Still waiting on your night status",
      }
    : {
        body: `Your hostel asks at ${at}. Answer here — you do not need to open the app.`,
        title: "Are you in the hostel tonight?",
      };
}

/**
 * The identifier the handset matches against its registered category.
 *
 * Must equal `NIGHT_STATUS_CATEGORY` in
 * `apps/mobile/src/lib/night-status-notification.ts`. A mismatch is not an
 * error anywhere — the notification simply arrives with no buttons on it — so
 * the two constants name each other in their comments and this one is the
 * reason that file's is not free to change.
 */
export const NIGHT_STATUS_CATEGORY = "night-status";

/** Where a button on the prompt posts, with the token below instead of a session. */
export const NIGHT_STATUS_ANSWER_PATH = "/api/v1/resident/night-status/answer";

/**
 * What one resident's copy of the prompt carries so its buttons can answer.
 *
 * ## Why the push carries its own credential
 *
 * The prompt is answered from the shade, usually hours after the app last ran.
 * The phone's access token lives fifteen minutes, so by eight o'clock it has
 * expired, and refreshing it from a background process races the app's own
 * rotation — which is how a resident gets logged out for answering. Every
 * answer tapped on a real phone was coming back 401 and waiting in a queue for
 * the next time the app was opened.
 *
 * So each resident's copy carries a token good for exactly one thing: setting
 * that resident's night status, in that hostel, for that night. It expires when
 * the night does, it is signed as a purpose token so it can never pass as an
 * access token, and it opens nothing else.
 */
export async function nightAnswerData(
  input: { hostelId: string; night: string; userId: string },
  now: Date = new Date(),
) {
  const ttlSeconds = Math.max(
    60,
    Math.floor((nightEndsAt(input.night).getTime() - now.getTime()) / 1000),
  );

  return {
    answerPath: NIGHT_STATUS_ANSWER_PATH,
    answerToken: await signPurposeToken({
      claims: { hostelId: input.hostelId, night: input.night },
      purpose: "night-status-answer",
      ttlSeconds,
      userId: input.userId,
    }),
  };
}

/**
 * Sends tonight's prompts. Idempotent per hostel and night.
 *
 * One run is one lean pass over the settings collection — one document per
 * hostel — which stays cheap well past the point where anything else here would
 * need rethinking.
 */
/** Split out only so the `Promise.all` above stays readable. */
function readNightStatusSettings() {
  return HostelSettingsModel.find({})
    .select({ "attendance.nightStatus": 1, hostelId: 1 })
    .lean<SettingsRecord[]>();
}

export async function runNightStatusPrompts(
  now: Date = new Date(),
): Promise<NightStatusPromptResult> {
  await connectToDatabase();

  /*
   * Every live hostel, then its settings on top — not the settings collection
   * on its own.
   *
   * The obvious query is `find({ "attendance.nightStatus.promptEnabled": true })`
   * and it is wrong now that the prompt defaults on, because it can only ever
   * return hostels that have a settings **document**. A hostel whose warden has
   * never opened the settings screen has none at all, so it would be skipped
   * forever while its own configuration said the prompt was enabled — the
   * settings screen and the sender disagreeing, silently, about every hostel
   * that never touched a setting.
   *
   * Both collections hold one document per hostel, so this is two bounded lean
   * reads either way.
   */
  const [hostels, settings] = await Promise.all([
    HostelModel.find({
      isDeleted: false,
      /*
       * A draft or rejected listing has no residents to ask, and a suspended
       * one should not be notifying anybody on the hostel's behalf.
       */
      status: { $in: ["APPROVED", "PUBLISHED"] },
    })
      .select({ _id: 1 })
      .lean<HostelRecord[]>(),
    readNightStatusSettings(),
  ]);

  const settingsByHostel = new Map(
    (settings ?? []).map((row) => [row.hostelId.toString(), row]),
  );
  const candidates = duePrompts(
    (hostels ?? []).map(
      (hostel) =>
        settingsByHostel.get(hostel._id.toString()) ?? { hostelId: hostel._id },
    ),
    now,
  );

  if (candidates.length === 0) {
    return { due: 0, residents: 0, sent: 0, skipped: 0 };
  }

  const night = nightKey(now);
  const hostelIds = candidates.map((candidate) => candidate.hostelId);

  /*
   * Everyone who could be asked, and everyone who already answered, in two
   * queries rather than two per hostel.
   *
   * `night` is matched rather than `checkedAt` compared: the stored key is what
   * makes "answered tonight" mean the same thing here, on the warden's board and
   * in the app. Rows written before that field existed have none, so they never
   * match — which is correct, because an answer from before this shipped is not
   * an answer about tonight.
   */
  const [residents, answered] = await Promise.all([
    ResidentModel.find({
      hostelId: { $in: hostelIds },
      isDeleted: false,
      status: "ACTIVE",
      userId: { $exists: true, $ne: null },
    })
      .select({ hostelId: 1, userId: 1 })
      .lean<ResidentRecord[]>(),
    NightStatusModel.find({ hostelId: { $in: hostelIds }, night })
      .select({ residentId: 1 })
      .lean<{ residentId: Types.ObjectId }[]>(),
  ]);

  const answeredIds = new Set(
    (answered ?? []).map((row) => row.residentId.toString()),
  );
  const toAskByHostel = new Map<string, string[]>();

  for (const resident of residents ?? []) {
    if (!resident.userId || answeredIds.has(resident._id.toString())) {
      continue;
    }

    const key = resident.hostelId.toString();
    const list = toAskByHostel.get(key) ?? [];

    list.push(resident.userId.toString());
    toAskByHostel.set(key, list);
  }

  let sent = 0;
  let skipped = 0;
  let reached = 0;

  for (const candidate of candidates) {
    const hostelId = candidate.hostelId.toString();
    const userIds = toAskByHostel.get(hostelId) ?? [];

    /*
     * Nobody left to ask is **not** claimed. A hostel where everybody happened
     * to answer early should still be promptable if somebody's answer is
     * withdrawn later in the window, and claiming a night we did not use would
     * silently consume it.
     */
    if (userIds.length === 0) {
      skipped += 1;
      continue;
    }

    /*
     * The claim, before the send. A duplicate key here means another run — or
     * this one, retried — already holds this night, and losing that race is a
     * successful outcome rather than an error to report.
     */
    /*
     * Whether anybody in this hostel has been asked tonight yet. Usually the
     * same as "round 0", but not after a missed run or a prompt switched on at
     * 21:40: whoever is asked first must get the question, not "still waiting".
     */
    const firstOfNight = !(await NightStatusPromptModel.exists({
      hostelId: candidate.hostelId,
      night,
    }));

    try {
      await NightStatusPromptModel.create({
        hostelId: candidate.hostelId,
        /*
         * The round is folded into `kind` because `kind` is what the unique
         * index covers — `{ hostelId, night, kind }`, already built in
         * production. A separate `round` field would need that index dropped
         * first, or every round after the first would collide on "REMINDER".
         */
        kind: candidate.round === 0 ? "PROMPT" : `REMINDER_${candidate.round}`,
        night,
        notifiedCount: userIds.length,
        promptTime: candidate.promptTime,
        round: candidate.round,
      });
    } catch {
      skipped += 1;
      continue;
    }

    const { body, title } = promptMessage(
      candidate.promptTime,
      firstOfNight ? "PROMPT" : "REMINDER",
    );

    /*
     * The bell row, one per resident, with the same three answers as buttons.
     *
     * `push: false` because the Expo send is batched below — one round trip for
     * the hostel instead of one per resident. The row still has to exist: a
     * resident who swipes the notification away without answering, or whose
     * phone had notifications off entirely, has to be able to find the question
     * somewhere, and the bell is where every other unanswered thing in this app
     * lives.
     *
     * The actions post to the same endpoint the notification buttons do, so
     * there is one write path for an answer regardless of which surface it came
     * from.
     */
    await Promise.all(
      (firstOfNight ? userIds : []).map((userId) =>
        createInAppNotification({
          actions: [
            {
              endpoint: "/api/v1/resident/night-status",
              key: "INSIDE_HOSTEL",
              label: "Inside",
              method: "POST",
              payload: { source: "PUSH_ACTION", status: "INSIDE_HOSTEL" },
              tone: "primary",
            },
            {
              endpoint: "/api/v1/resident/night-status",
              key: "OUTSIDE_HOSTEL",
              label: "Outside",
              method: "POST",
              payload: { source: "PUSH_ACTION", status: "OUTSIDE_HOSTEL" },
            },
          ],
          body,
          category: "NIGHT_STATUS",
          data: { kind: candidate.kind, night, promptTime: candidate.promptTime },
          hostelId,
          /*
           * `NORMAL`, deliberately. This is a routine evening question, not an
           * alarm — spending a high-priority wake on it every single night is
           * how the channel earns itself a mute. The SOS path is what `HIGH` is
           * for.
           */
          priority: "NORMAL",
          push: false,
          title,
          userId,
        }),
      ),
    );

    const dataByUser = Object.fromEntries(
      await Promise.all(
        userIds.map(async (userId) => [
          userId,
          await nightAnswerData({ hostelId, night, userId }, now),
        ]),
      ),
    );

    const result = await sendPushToUsers(userIds, {
      body,
      category: "NIGHT_STATUS",
      /* The buttons. Everything above is what happens when they are not there. */
      categoryId: NIGHT_STATUS_CATEGORY,
      data: { kind: candidate.kind, night, promptTime: candidate.promptTime },
      dataByUser,
      hostelId,
      priority: "NORMAL",
      title,
    });

    sent += 1;
    reached += result.sent;
  }

  return { due: candidates.length, residents: reached, sent, skipped };
}
