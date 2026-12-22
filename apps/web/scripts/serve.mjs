/**
 * Starts the site inside its image (apps/web/Dockerfile): Next's own standalone
 * `server.js`, then drops the prerendered pages once. They date from the build, and a
 * change made since then was announced to an older container, not this one.
 */
const port = Number(process.env.PORT) || 3000;

await import("./server.js");

const headers = { authorization: `Bearer ${process.env.REVALIDATE_SECRET?.trim() ?? ""}` };
for (let i = 0; process.env.REVALIDATE_SECRET && i < 100; i++) {
  try {
    const { status } = await fetch(`http://127.0.0.1:${port}/api/revalidate?scope=site`, { headers, method: "POST" });
    console.log(`serve: build-time pages dropped (${status})`);
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
