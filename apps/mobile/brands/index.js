/* global __dirname */
const fs = require("fs");
const path = require("path");

/**
 * A client's own app: this app's settings with the client's names, addresses and pictures
 * (docs/NATIVE_BRANDING.md H1). `app.config.js` loads this file only when `BRAND=<slug>` is
 * set, so nothing in `brands/` is part of HostelPalika's own app or its update fingerprint.
 *
 * `brands/<slug>/` holds `brand.json` and pictures named like the ones they stand in for in
 * `assets/images/`. No secrets.
 */
const SHAPES = {
  color: /^#[0-9a-f]{6}$/,
  host: /^[a-z0-9-]+(\.[a-z0-9-]+)+$/,
  name: /^\S.{0,28}\S$/,
  package: /^com\.softmato\.[a-z][a-z0-9]+$/,
  scheme: /^[a-z][a-z0-9]+$/,
};

function readBrand(slug) {
  // The same rule as the brand record's `slug`: the folder, the channel and the end of the app id are one name.
  if (!/^[a-z][a-z0-9]{2,30}$/.test(slug)) throw new Error(`"${slug}" is not a brand's folder name.`);

  const file = path.join(__dirname, slug, "brand.json");
  if (!fs.existsSync(file)) throw new Error(`There is no brand "${slug}": ${file} is missing.`);

  const brand = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [key, shape] of Object.entries(SHAPES)) {
    if (!shape.test(brand[key] ?? "")) throw new Error(`${slug}/brand.json: "${key}" is missing or not right.`);
  }
  if (brand.package !== `com.softmato.${slug}`) throw new Error(`${slug}/brand.json: "package" has to end in the folder's name.`);
  // The server sends people back to `<slug>://` (Google Drive, `backup.go`).
  if (brand.scheme !== slug) throw new Error(`${slug}/brand.json: "scheme" has to be the folder's name.`);
  // Ours: two apps of one name would open each other's links and refuse to install side by side.
  if (brand.package === "com.softmato.hostelpalika" || brand.scheme === "hostelpalika" || brand.host === "hostelpalika.com") {
    throw new Error(`${slug}/brand.json names HostelPalika's own app.`);
  }

  return brand;
}

/** Our own pages in the app, which a client's app does not have (`OURS_ONLY` in `src/lib/client-brand.ts`). */
const OUR_LINKS = /^\/(ref|inquiry|community)\b/;

function brandedConfig(config, slug) {
  const brand = readBrand(slug);
  const project = JSON.parse(fs.readFileSync(path.join(__dirname, "project.json"), "utf8"));
  const inJson = (text) => JSON.stringify(text).slice(1, -1);

  // Every name at once, so a setting added to app.json later cannot be forgotten here.
  const theirs = JSON.parse(
    JSON.stringify(config)
      .replaceAll("com.softmato.hostelpalika", brand.package)
      .replaceAll("hostelpalika.com", brand.host)
      .replaceAll("HostelPalika", inJson(brand.name))
      .replaceAll('"hostelpalika"', JSON.stringify(brand.scheme))
      .replaceAll("#0a8a4b", brand.color)
      .replace(/\.\/assets\/images\/([\w-]+\.png)/g, (_, picture) => {
        if (!fs.existsSync(path.join(__dirname, slug, picture))) throw new Error(`brands/${slug}/${picture} is missing.`);

        return `./brands/${slug}/${picture}`;
      }),
  );

  const { eas: _ours, ...extra } = theirs.extra;
  const { url: _url, ...updates } = theirs.updates;

  return {
    ...theirs,
    android: {
      ...theirs.android,
      // Their own Firebase app, handed over by the release job; ours would take their messages.
      googleServicesFile: undefined,
      intentFilters: theirs.android.intentFilters.map((filter) => ({
        ...filter,
        data: filter.data.filter((link) => !OUR_LINKS.test(link.path ?? link.pathPrefix ?? "")),
      })),
    },
    // One Expo project for every client, a channel each (H3).
    extra: { ...extra, ...(project.projectId ? { eas: { projectId: project.projectId } } : {}) },
    owner: project.owner,
    slug: project.slug,
    updates: { ...updates, ...(project.projectId ? { url: `https://u.expo.dev/${project.projectId}` } : {}) },
  };
}

module.exports = { brandedConfig, readBrand };
