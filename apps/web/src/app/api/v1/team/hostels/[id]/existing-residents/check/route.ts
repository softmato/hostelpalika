import { fieldTeamExistingResidents } from "@/modules/residents/existing-residents.routes";

export const runtime = "nodejs";

/** Checks lines still being typed in the sheet. Saves nothing. */
export const { POST } = fieldTeamExistingResidents.check;
