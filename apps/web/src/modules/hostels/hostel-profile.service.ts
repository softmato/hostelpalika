import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { connectToDatabase } from "@/lib/db";
import { buildAddressQuery } from "@/lib/maps/geocoding";
import { geocodeAndCacheHostel } from "@/modules/hostels/hostel-geo.service";
import { type RoomConfiguration, summarizeConfigurations } from "@/modules/hostels/hostel-capacity.service";
import { isRoomTracking, syncTypeCounts, typeChangeRefusal } from "@/modules/hostels/hostel-rooms.service";
import { getOpenFeeSchedule } from "@/modules/finance/fee-schedule.service";
import { sendNotificationEmail } from "@/modules/residents/resident-notify";
import { afterResponse } from "@/lib/after-response";
import { type ImageVariantRecord, optimizeImage } from "@/lib/image-optimizer";
import mongoose, { type Model, type Types } from "mongoose";
import { getPublicUrl, publicBucket } from "@/lib/r2";
import { BookingModel } from "@hostel/db/models/Booking";
import { ExistingResidentListModel } from "@hostel/db/models/ExistingResidentList";
import { FeeScheduleModel } from "@hostel/db/models/FeeSchedule";
import { FileAssetModel } from "@hostel/db/models/FileAsset";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelRoomModel } from "@hostel/db/models/HostelRoom";
import { ResidentModel } from "@hostel/db/models/Resident";
import { ResidentApplicationModel } from "@hostel/db/models/ResidentApplication";
import { UserModel } from "@hostel/db/models/User";
import { hostelChangeRequestEmail } from "@hostel/shared/email/templates/platform/team-requests";
import type {
  hostelAdminProfileQuerySchema,
  hostelAdminProfileUpdateSchema,
  hostelChangeRequestSchema,
  hostelPhotoCreateSchema,
  hostelPhotoDeleteQuerySchema,
  roomTypeRenameSchema,
} from "@/lib/hostels/hostel.validation";
import {
  findScopedHostel,
  HostelServiceError,
  normalizeObjectId,
  serializeHostel,
  auditHostelAction,
  definedUpdate,
  type HostelRecord,
} from "@/modules/hostels/hostel.service";
import type { ApiPrincipal } from "@/lib/api-auth";
import type { z } from "zod";
import { hostelCode } from "@/lib/hostel-code";
import { revalidatePublicPages } from "@/lib/revalidate-public";

type HostelAdminProfileQuery = z.infer<typeof hostelAdminProfileQuerySchema>;
type HostelAdminProfileUpdateInput = z.infer<typeof hostelAdminProfileUpdateSchema>;
type HostelPhotoCreateInput = z.infer<typeof hostelPhotoCreateSchema>;
type HostelPhotoDeleteQuery = z.infer<typeof hostelPhotoDeleteQuerySchema>;
type HostelChangeRequestInput = z.infer<typeof hostelChangeRequestSchema>;

/** Post-approval renames allowed before the superadmin flow takes over. */
const NAME_CHANGE_LIMIT = 2;
/** ROOM is per room type, the others are per hostel. */
const PHOTO_LIMITS = { EXTERIOR: 3, INTERIOR: 20, ROOM: 10 } as const;
const LOCKED_NAME_STATUSES = new Set(["APPROVED", "PUBLISHED"]);

export async function getHostelAdminProfile(
  query: HostelAdminProfileQuery,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, query.hostelId);

  return {
    // The Hostel ID the pricing page's "Get plan" checkout asks for. Only on the
    // hostel's own profile — `serializeHostel` also feeds public reads.
    hostel: { ...serializeHostel(hostel), hostelCode: hostelCode(String(hostel._id)) },
    /*
     * Whether the rents on this profile came from the rate card. The screen
     * renders them as facts with a link to the rate card when they did, and as
     * editable fields when the hostel has no card yet — which is every hostel on
     * its first day.
     */
    pricedByRateCard: Boolean(await getOpenFeeSchedule(hostel._id)),
  };
}

/** "Gym" and "gym" are one name, whether it has beds or not. */
export function nameClash(names: string[]) {
  const seen = new Set<string>();

  return names.find((name) => seen.size === seen.add(name.trim().toLowerCase()).size) ?? null;
}

const nameTaken = (name: string) =>
  new HostelServiceError(`You already have "${roomTypeLabel(name)}". Use another name.`, "ROOM_TYPE_TAKEN", 409);

/**
 * Renames a room type or a shared space. The name is the key everything matches
 * on — rent, beds, photos, residents, bookings — so every place that holds it
 * changes in one transaction. Past rate cards and residents who left change too:
 * an old month is still priced by looking the name up. Bills already made keep
 * the words they were printed with.
 */
export async function renameRoomType(input: z.infer<typeof roomTypeRenameSchema>, principal: ApiPrincipal) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, input.hostelId);
  const { from, to } = input;
  const types = (hostel.roomConfigurations ?? []).map((config) => config.roomType);
  const spaces = (hostel.sharedSpaces ?? []).map((space) => space.name);
  const isSpace = spaces.includes(from);

  if (!isSpace && !types.includes(from)) {
    throw new HostelServiceError(`"${from}" is not one of your room types.`, "ROOM_TYPE_NOT_FOUND", 404);
  }
  if (isSpace && to.length > 40) {
    throw new HostelServiceError("Keep the name within 40 characters.", "ROOM_TYPE_NAME_TOO_LONG", 422);
  }
  if ([...types, ...spaces].some((name) => name !== from && name.toLowerCase() === to.toLowerCase())) throw nameTaken(to);

  if (from !== to) {
    await mongoose.connection.transaction(async (session) => {
      /** Sets `field` on the rows of `list` that hold the old name; `field` alone is a top-level one. */
      const rename = (model: Model<unknown>, filter: Record<string, unknown>, field: string, list?: string) =>
        list
          ? model.updateMany(
              { ...filter, [`${list}.${field}`]: from },
              { $set: { [`${list}.$[row].${field}`]: to } },
              { arrayFilters: [{ [`row.${field}`]: from }], session },
            )
          : model.updateMany({ ...filter, [field]: from }, { $set: { [field]: to } }, { session });
      const own = { _id: hostel._id };
      const theirs = { hostelId: hostel._id };

      if (isSpace) await rename(HostelModel, own, "name", "sharedSpaces");
      else await rename(HostelModel, own, "roomType", "roomConfigurations");
      await rename(HostelModel, own, "roomType", "photos");
      await rename(HostelModel, own, "roomType", "shortStays.rates");
      await HostelModel.updateOne({ ...own, roomTypes: from }, { $set: { "roomTypes.$": to } }, { session });
      await HostelModel.updateOne(own, { $set: { updatedBy: principal.userId } }, { session });

      if (isSpace) await rename(HostelRoomModel, { ...theirs, roomType: from }, "usedAs");
      await rename(HostelRoomModel, theirs, "roomType");

      if (!isSpace) {
        await rename(ResidentModel, theirs, "roomType");
        await rename(ResidentApplicationModel, theirs, "roomType");
        await rename(BookingModel, theirs, "roomType");
        await rename(FeeScheduleModel, theirs, "roomType", "rates");
        await rename(ExistingResidentListModel, theirs, "roomType", "rows");
      }
    });
    await auditHostelAction(principal, hostel._id, "ROOM_TYPE_RENAMED", { from, to });
    revalidatePublicPages();
  }

  return { hostel: serializeHostel(await findScopedHostel(principal, input.hostelId)) };
}

/** Refuses a bed count smaller than the people already living in one of the type's rooms. */
async function assertRoomsFit(hostelId: Types.ObjectId, resized: { beds: number; roomType: string }[]) {
  for (const { beds, roomType } of resized) {
    const rooms = await HostelRoomModel.find({ hostelId, isDeleted: false, roomType })
      .select("number")
      .lean<{ _id: Types.ObjectId; number: string }[]>();
    const living = await ResidentModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          isDeleted: { $ne: true },
          roomId: { $in: rooms.map((room) => room._id) },
          status: { $in: ["PENDING", "ACTIVE", "SUSPENDED"] },
        },
      },
      { $group: { _id: "$roomId", count: { $sum: 1 } } },
    ]);

    for (const { _id, count } of living) {
      const number = rooms.find((room) => room._id.equals(_id))?.number ?? "";
      const refusal = typeChangeRefusal(number, count, roomType, beds);

      if (refusal) throw new HostelServiceError(refusal, "ROOM_TOO_SMALL", 409);
    }
  }
}

export async function updateHostelAdminProfile(
  input: HostelAdminProfileUpdateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, input.hostelId);
  const profileUpdate = definedUpdate(input, ["hostelId"]);

  /*
   * The PAN/VAT number is written once. It is what a branch has to match, so
   * an owner who could change it could re-point their business at anybody's
   * branch; a correction goes through a superadmin.
   */
  if (profileUpdate.panNumber && hostel.panNumber) {
    delete profileUpdate.panNumber;
  }

  /*
   * Prices are not editable here once a rate card exists.
   *
   * They used to be, and that was the second half of the platform's worst
   * pricing bug: `roomConfigurations[].monthlyRent` and `pricing` were typed on
   * this form while `FeeSchedule` was typed on the rate-card screen, both were
   * read as "the rent" by different pages, and nothing compared them. A hostel
   * ended up advertising 18,000 and invoicing 174,000.
   *
   * The rate card is the source now and this listing is written from it
   * (`projectScheduleOntoListing`), so accepting a rent here would let this form
   * silently overwrite the projection until the next rate change put it back —
   * a price that changes depending on which screen was saved last.
   *
   * Stripped rather than refused: an owner editing their photos and their
   * address should not be stopped because the form also carries a rent field
   * that is now read-only. `pricedByRateCard` on the profile response is how the
   * screen knows to render those fields as facts with a link to the rate card.
   */
  const openSchedule = await getOpenFeeSchedule(hostel._id);

  /*
   * A whole unit (Phase F) stays one when the form does not say: an app from
   * before the flag sends the list without it, and must not turn a 2 BHK back
   * into beds. A unit has one place per room. The bed's name is kept the same way.
   */
  const resized: { beds: number; roomType: string }[] = [];

  if (Array.isArray(profileUpdate.roomConfigurations)) {
    const storedByRoomType = new Map((hostel.roomConfigurations ?? []).map((configuration) => [configuration.roomType, configuration]));

    profileUpdate.roomConfigurations = (
      profileUpdate.roomConfigurations as RoomConfiguration[]
    ).map((configuration) => {
      const stored = storedByRoomType.get(configuration.roomType);
      const unit = configuration.unit ?? stored?.unit ?? false;
      const bedName = configuration.bedName ?? stored?.bedName;
      const items = configuration.items ?? stored?.items;
      const bedsPerRoom = unit ? 1 : configuration.bedsPerRoom;

      if (stored && bedsPerRoom && bedsPerRoom !== stored.bedsPerRoom) {
        resized.push({ beds: bedsPerRoom, roomType: configuration.roomType });
      }

      return { ...configuration, bedName: bedName || undefined, bedsPerRoom, items: items?.length ? items : undefined, unit };
    });

    await assertRoomsFit(hostel._id, resized);
  }

  if (openSchedule) {
    delete profileUpdate.pricing;

    if (Array.isArray(profileUpdate.roomConfigurations)) {
      const rentByRoomType = new Map(
        (hostel.roomConfigurations ?? []).map((configuration) => [
          configuration.roomType,
          configuration.monthlyRent,
        ]),
      );

      profileUpdate.roomConfigurations = (
        profileUpdate.roomConfigurations as { monthlyRent?: number; roomType: string }[]
      ).map((configuration) => ({
        ...configuration,
        // A room type invented on this form has no rate yet; keeping the
        // submitted figure lets the owner list it before finance prices it,
        // and the next rate card overwrites it.
        monthlyRent:
          rentByRoomType.get(configuration.roomType) ?? configuration.monthlyRent,
      }));
    }
  }

  // roomConfigurations is the source of truth for occupancy, so any edit to it
  // has to bring the derived capacity totals along or the dashboard and the
  // public listing start disagreeing.
  let droppedRoomTypes: string[] = [];
  const spaceNames = (input.sharedSpaces ?? hostel.sharedSpaces ?? []).map((space) => space.name);
  const typeNames = (input.roomConfigurations ?? hostel.roomConfigurations ?? []).map((config) => config.roomType);
  const droppedSpaces = input.sharedSpaces
    ? (hostel.sharedSpaces ?? []).map((space) => space.name).filter((name) => !spaceNames.includes(name))
    : [];

  if (spaceNames.length > 0 && (input.sharedSpaces || input.roomConfigurations)) {
    const clash = nameClash([...new Set(typeNames), ...spaceNames]);

    if (clash) throw nameTaken(clash);
  }

  if (input.roomConfigurations) {
    profileUpdate.capacitySummary = summarizeConfigurations(profileUpdate.roomConfigurations as RoomConfiguration[]);

    // Dropping a room type takes its photos with it — an orphaned ROOM photo
    // would otherwise keep standing in as fallback imagery for a room type
    // the hostel no longer offers.
    const keptTypes = new Set(input.roomConfigurations.map((config) => config.roomType));

    // A room type somebody lives in cannot go — they would hold a bed in a type
    // the hostel no longer has. An empty one takes its numbered rooms with it.
    droppedRoomTypes = (hostel.roomConfigurations ?? [])
      .map((config) => config.roomType)
      .filter((roomType) => !keptTypes.has(roomType));

    if (droppedRoomTypes.length > 0) {
      const occupied = await ResidentModel.findOne({
        hostelId: hostel._id,
        isDeleted: false,
        roomType: { $in: droppedRoomTypes },
        status: { $in: ["PENDING", "ACTIVE", "SUSPENDED"] },
      })
        .select("roomType")
        .lean<{ roomType: string } | null>();

      if (occupied) {
        throw new HostelServiceError(
          `Residents live in ${roomTypeLabel(occupied.roomType)}. Move them to another room type before removing it.`,
          "ROOM_TYPE_OCCUPIED",
          409,
        );
      }
    }
  }

  // After approval a hostel may rename itself only NAME_CHANGE_LIMIT times;
  // anything past that goes through the superadmin change-request flow.
  const isRename = input.name !== undefined && input.name !== hostel.name;
  const renameIsLocked = LOCKED_NAME_STATUSES.has(hostel.status);

  if (isRename && renameIsLocked) {
    if ((hostel.nameChangeCount ?? 0) >= NAME_CHANGE_LIMIT) {
      throw new HostelServiceError(
        "Hostel name change limit reached. Send a change request to the platform team instead.",
        "NAME_CHANGE_LIMIT_REACHED",
        403,
      );
    }
  }

  /*
   * `location` is merged field by field, never replaced. A `$set` of the whole
   * object dropped every field the form did not send: the stored MANUAL flag
   * (so KYC's map-pin step unticked and the re-geocode below could pull the
   * pin back to the area centroid), the `landmark` and the pasted `mapLink`.
   * A field left out keeps its value; an empty string clears it.
   */
  const locationSet: Record<string, unknown> = {};
  const locationUnset: Record<string, ""> = {};

  for (const [key, value] of Object.entries(input.location ?? {})) {
    if (value === "") {
      locationUnset[`location.${key}`] = "";
    } else if (value !== undefined) {
      locationSet[`location.${key}`] = value;
    }
  }

  delete profileUpdate.location;

  let updatedHostel = await HostelModel.findOneAndUpdate(
    { _id: hostel._id, isDeleted: false },
    {
      $set: {
        ...profileUpdate,
        ...locationSet,
        updatedBy: principal.userId,
      },
      ...(Object.keys(locationUnset).length > 0 ? { $unset: locationUnset } : {}),
      ...(isRename && renameIsLocked ? { $inc: { nameChangeCount: 1 } } : {}),
      // A $pull, not a rewrite from the read above: a photo added meanwhile survives.
      ...(input.roomConfigurations || droppedSpaces.length > 0
        ? { $pull: { photos: { kind: "ROOM", roomType: { $nin: [...typeNames, ...spaceNames] } } } }
        : {}),
    },
    { new: true },
  ).lean<HostelRecord | null>();

  if (!updatedHostel) {
    throw new HostelServiceError("Hostel was not found.", "HOSTEL_NOT_FOUND", 404);
  }

  await auditHostelAction(principal, hostel._id, "HOSTEL_PROFILE_UPDATED");

  if (droppedRoomTypes.length + droppedSpaces.length > 0) {
    await HostelRoomModel.updateMany(
      { hostelId: hostel._id, isDeleted: false, roomType: { $in: [...droppedRoomTypes, ...droppedSpaces] } },
      { $set: { isDeleted: true, updatedBy: principal.userId } },
    );
  }

  // The numbered rooms take their type's new bed count, then the free beds are counted again.
  if (resized.length > 0) {
    for (const { beds, roomType } of resized) {
      await HostelRoomModel.updateMany({ hostelId: hostel._id, isDeleted: false, roomType }, { $set: { beds, updatedBy: principal.userId } });
    }

    if (await isRoomTracking(hostel._id)) {
      await syncTypeCounts(hostel._id);
      updatedHostel = (await HostelModel.findById(hostel._id).lean<HostelRecord | null>()) ?? updatedHostel;
    }
  }

  // Refresh coordinates + nearby places when the address changed, the pin
  // moved, or coordinates are missing. Best-effort — never fail the save on a
  // map-provider hiccup (ARCHITECTURE.md §4.3). geocodeAndCacheHostel keeps a
  // MANUAL pin as-is and only rebuilds the nearby cache around it.
  const beforeAddress = buildAddressQuery(hostel.location ?? {});
  const afterAddress = buildAddressQuery(updatedHostel.location ?? {});
  const missingCoords =
    updatedHostel.location?.lat == null || updatedHostel.location?.lng == null;
  const pinMoved =
    hostel.location?.lat !== updatedHostel.location?.lat ||
    hostel.location?.lng !== updatedHostel.location?.lng;

  if (afterAddress && (missingCoords || pinMoved || beforeAddress !== afterAddress)) {
    const geo = await geocodeAndCacheHostel(String(updatedHostel._id)).catch(() => null);
    if (geo) {
      updatedHostel.location = {
        ...updatedHostel.location,
        lat: geo.coordinates.lat,
        lng: geo.coordinates.lng,
        locationSource: geo.source,
      };
    }
  }

  revalidatePublicPages();

  return {
    hostel: serializeHostel(updatedHostel),
    pricedByRateCard: Boolean(openSchedule),
  };
}

export async function addHostelAdminProfilePhoto(
  input: HostelPhotoCreateInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, input.hostelId);

  // ROOM photos are capped per room type, not across the whole hostel, so ten
  // shots of "Four Sharing" never eat into what "Single Room" can hold.
  if (input.kind === "ROOM") {
    const known =
      (hostel.roomConfigurations ?? []).some((config) => config.roomType === input.roomType) ||
      (hostel.sharedSpaces ?? []).some((space) => space.name === input.roomType);

    if (!known) {
      throw new HostelServiceError(
        `"${input.roomType}" is not one of your room types.`,
        "ROOM_TYPE_NOT_FOUND",
        404,
      );
    }
  }

  const kindCount = (hostel.photos ?? []).filter(
    (photo) =>
      (photo.kind ?? "INTERIOR") === input.kind &&
      (input.kind !== "ROOM" || photo.roomType === input.roomType),
  ).length;

  if (kindCount >= PHOTO_LIMITS[input.kind]) {
    const scope =
      input.kind === "ROOM"
        ? `photo(s) for "${input.roomType}"`
        : `${input.kind.toLowerCase()} photo(s)`;

    throw new HostelServiceError(
      `You can upload at most ${PHOTO_LIMITS[input.kind]} ${scope}. Remove one first.`,
      "PHOTO_LIMIT_REACHED",
      422,
    );
  }

  const updatedHostel = await HostelModel.findOneAndUpdate(
    { _id: hostel._id, isDeleted: false },
    {
      $push: {
        photos: {
          alt: input.alt,
          fileAssetId: input.fileAssetId,
          kind: input.kind,
          roomType: input.kind === "ROOM" ? input.roomType : undefined,
          url: input.url,
        },
      },
      $set: {
        updatedBy: principal.userId,
      },
    },
    { new: true },
  ).lean<HostelRecord | null>();

  if (!updatedHostel) {
    throw new HostelServiceError("Hostel was not found.", "HOSTEL_NOT_FOUND", 404);
  }

  await auditHostelAction(principal, hostel._id, "HOSTEL_PROFILE_PHOTO_ADDED");

  if (input.fileAssetId) {
    const fileAssetId = String(input.fileAssetId);
    afterResponse(() => attachPhotoVariant(hostel._id, fileAssetId));
  }

  return {
    hostel: serializeHostel(updatedHostel),
  };
}

/**
 * Makes the photo's 640px WebP (beside the original in the public bucket) and
 * records its URL on every hostel photo that points at the asset, so listing
 * cards stop downloading camera originals. Idempotent and best-effort: a
 * private asset, a non-image or a missing resizer leaves `url` as the only copy.
 */
export async function attachPhotoVariant(hostelId: Types.ObjectId | string, fileAssetId: string) {
  const asset = await FileAssetModel.findOne({ _id: fileAssetId, isDeleted: false });

  if (!asset || asset.bucket !== publicBucket() || !asset.mimeType?.startsWith("image/")) {
    return null;
  }

  let medium = (asset.variants as ImageVariantRecord[] | undefined)?.find(
    (variant) => variant.variant === "MEDIUM",
  );

  if (!medium) {
    const variants = await optimizeImage(asset.bucket, asset.key, asset.mimeType);
    medium = variants.find((variant) => variant.variant === "MEDIUM");
    if (!medium) return null;
    asset.variants = variants;
    await asset.save();
  }

  const mediumUrl = getPublicUrl(medium.key);
  await HostelModel.updateOne(
    { _id: hostelId },
    { $set: { "photos.$[photo].mediumUrl": mediumUrl } },
    { arrayFilters: [{ "photo.fileAssetId": asset._id }] },
  );

  return mediumUrl;
}

/**
 * Emails every superadmin a locked-field change request (extra hostel renames,
 * owner name, or account email). The superadmin verifies, applies the change in
 * the platform portal, and the resulting notification email closes the loop.
 */
export async function requestHostelProfileChange(
  input: HostelChangeRequestInput,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, input.hostelId);
  const superadmins = await UserModel.find({
    isDeleted: { $ne: true },
    role: "SUPERADMIN",
    status: "ACTIVE",
  }).lean<Array<{ email: string }>>();

  const changeLabel = {
    HOSTEL_NAME: "Hostel name",
    OWNER_EMAIL: "Owner account email",
    OWNER_NAME: "Owner name",
  }[input.changeType];

  await auditHostelAction(principal, hostel._id, "HOSTEL_CHANGE_REQUESTED", {
    changeType: input.changeType,
    reason: input.reason ?? "",
    requestedValue: input.requestedValue,
  });

  const changeEmail = hostelChangeRequestEmail({
    change: changeLabel,
    hostelName: hostel.name ?? "",
    hostelSlug: hostel.slug ?? "",
    newValue: input.requestedValue,
    reason: input.reason,
  });

  await Promise.all(
    superadmins.map((admin) =>
      sendNotificationEmail({
        ours: true,
        action: "hostel_change_request",
        category: changeEmail.category, html: changeEmail.html,
        subject: changeEmail.subject,
        to: admin.email,
      }),
    ),
  );

  return {
    changeType: input.changeType,
    notifiedAdmins: superadmins.length,
    status: "SUBMITTED" as const,
  };
}

export async function deleteHostelAdminProfilePhoto(
  photoId: string,
  query: HostelPhotoDeleteQuery,
  principal: ApiPrincipal,
) {
  await connectToDatabase();

  const hostel = await findScopedHostel(principal, query.hostelId);
  const updatedHostel = await HostelModel.findOneAndUpdate(
    { _id: hostel._id, isDeleted: false },
    {
      $pull: {
        photos: {
          _id: normalizeObjectId(photoId),
        },
      },
      $set: {
        updatedBy: principal.userId,
      },
    },
    { new: true },
  ).lean<HostelRecord | null>();

  if (!updatedHostel) {
    throw new HostelServiceError("Hostel was not found.", "HOSTEL_NOT_FOUND", 404);
  }

  await auditHostelAction(principal, hostel._id, "HOSTEL_PROFILE_PHOTO_DELETED", {
    photoId,
  });

  return {
    hostel: serializeHostel(updatedHostel),
  };
}
