import { publicApi } from "@/lib/api";

/** `POST /public/creators`. The account waits on its email link, the coupon on us. */
export const signUpCreator = (input: { contact?: string; email: string; name: string; password: string; username: string }) =>
  publicApi.post("/public/creators", input);
