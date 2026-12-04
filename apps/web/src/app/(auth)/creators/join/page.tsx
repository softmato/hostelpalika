import type { Metadata } from "next";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import { CreatorSignupForm } from "./creator-signup-form";

export const metadata: Metadata = { title: `Become a ${PLATFORM_NAME} creator` };

/** A creator's own sign-up: the account, and a coupon a superadmin turns on. */
export default function CreatorJoinPage() {
  return <CreatorSignupForm />;
}
