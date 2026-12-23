import { model, models, Schema } from "mongoose";

/**
 * A signed-in person on their way from one address to the other, for a minute at most
 * (docs/NATIVE_BRANDING.md G1). Neither the code nor the secret is kept, only their hashes.
 * It is for somebody signed in (`sessionId`, `userId`), or for whoever Google just named (`google`).
 */
const moveCodeSchema = new Schema({
  challenge: { required: true, type: String },
  codeHash: { required: true, type: String },
  createdAt: { default: Date.now, type: Date },
  expiresAt: { required: true, type: Date },
  google: { default: undefined, type: Schema.Types.Mixed },
  /** The session they are leaving: signed out there, the code is worth nothing. */
  sessionId: { ref: "Session", type: Schema.Types.ObjectId },
  temporaryCredentialId: { default: null, ref: "TemporaryCredential", type: Schema.Types.ObjectId },
  /** A client's address; empty for ours. */
  to: { default: "", type: String },
  userId: { ref: "User", type: Schema.Types.ObjectId },
});

moveCodeSchema.index({ codeHash: 1 }, { unique: true });
moveCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const MoveCodeModel = models.MoveCode || model("MoveCode", moveCodeSchema);
