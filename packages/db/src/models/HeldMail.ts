import { model, models, Schema } from "mongoose";

/**
 * Mail that waits: a client's while its own mail domain does not work (docs/NATIVE_BRANDING.md
 * §7), and anybody's while Resend and Brevo take no more (docs/EMAIL_SYSTEM.md §0.6). Written by
 * either server as it was before it was dressed, and sent by Go (`email.Sender.Release`).
 */
const heldMailSchema = new Schema({
  createdAt: { default: Date.now, type: Date },
  // None on our own mail to a person.
  hostelId: { ref: "Hostel", type: Schema.Types.ObjectId },
  mail: {
    attachments: [{ _id: false, content: Buffer, filename: String }],
    category: { default: "", type: String },
    html: { required: true, type: String },
    ours: { default: false, type: Boolean },
    replyTo: { default: "", type: String },
    subject: { required: true, type: String },
    to: [String],
    unsubscribe: { default: null, type: { _id: false, oneClickUrl: String, pageUrl: String } },
  },
});

// A week: news older than that is no news. The domain's owner has been told every day.
heldMailSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });
heldMailSchema.index({ hostelId: 1 });

export const HeldMailModel = models.HeldMail || model("HeldMail", heldMailSchema);
