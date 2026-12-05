// Ch 57 (web): paint the demo hostel's Plan billing page as it renders once the
// Max monthly invoice is paid. DOM only, in this tab: nothing is sent to the
// server and a reload puts the real page back. Values follow the component
// (hostel-admin-billing-page.tsx, portal-shell.tsx planLine) for Max · Monthly
// bought on Mangsir 11 2083 on a trial ending Poush 16: +1 BS month = Magh 16.
(() => {
  const main = document.querySelector("main");
  const leaf = (root, text) =>
    [...root.querySelectorAll("p,span,div,button,h2,h3")].find(
      (e) => e.children.length === 0 && e.textContent.trim() === text,
    );
  // A badge may carry a dot child: match its own text, then set it in place.
  const badgeOf = (root, text) =>
    [...root.querySelectorAll("span,div")].find((e) => e.textContent.trim().toUpperCase() === text && e.className.includes("border"));
  const setBadge = (el, text, tone) => {
    // Badge text is lowercase in the DOM; CSS uppercases it.
    el.textContent = text.toLowerCase();
    if (tone) el.className = el.className.replace(/border-warning\/40 bg-warning\/10 text-warning/, "border-success/40 bg-success/10 text-success");
  };
  const startsWith = (root, text) =>
    [...root.querySelectorAll("p,span")].find((e) => e.textContent.trim().startsWith(text));

  // Plan card
  const head = leaf(main, "Current plan");
  const name = head.nextElementSibling;
  name.innerHTML = 'Max<span class="font-normal text-muted-foreground"> · Monthly</span>';
  const badges = name.nextElementSibling;
  if (!badges.querySelector(".price-fake")) {
    badges.insertAdjacentHTML("beforeend", '<span class="price-fake text-xs text-muted-foreground">NPR 2,499 per cycle</span>');
  }
  const days = leaf(main, "35");
  if (days) days.textContent = "65";
  const until = startsWith(main, "Paid until");
  if (until) until.textContent = "Paid until Magh 16, 2083 BS";

  // Invoice row: PAID, nothing outstanding, no Pay button
  const invoiceLi = main.querySelector("ul > li");
  const planIcon = head.parentElement.previousElementSibling;
  const invoiceIcon = invoiceLi.firstElementChild.querySelector("svg");
  if (planIcon && invoiceIcon) planIcon.querySelector("svg")?.replaceWith(invoiceIcon.cloneNode(true));
  const open = badgeOf(invoiceLi, "OPEN");
  if (open) setBadge(open, "PAID", true);
  [...invoiceLi.querySelectorAll("p")].find((p) => p.textContent.includes("outstanding"))?.remove();
  [...invoiceLi.querySelectorAll("button,a")].find((b) => b.textContent.trim().startsWith("Pay "))?.remove();

  // Receipts: one settled Fonepay payment in place of the empty state
  const empty = [...main.querySelectorAll("p")].find((p) => p.textContent.includes("No payment has been received"));
  if (empty) {
    const ul = invoiceLi.parentElement.cloneNode(true);
    const li = ul.querySelector("li");
    const mark = li.firstElementChild;
    mark.className = mark.className.replace("bg-brand-teal/10 text-brand-teal", "bg-success/10 text-success");
    const receiptGlyph = empty.parentElement.querySelector("svg");
    if (receiptGlyph) {
      const g = receiptGlyph.cloneNode(true);
      g.setAttribute("class", (g.getAttribute("class") || "").replace("size-4", "size-5"));
      mark.querySelector("svg").replaceWith(g);
    }
    const ps = li.querySelectorAll("p");
    ps[0].textContent = "Fonepay";
    ps[1].textContent = "SRC-0001-794D";
    ps[2].textContent = "Mangsir 11, 2083 BS · ref FP7K29X4";
    ps[3].textContent = "NPR 2,499";
    const badge = badgeOf(li, "PAID");
    if (badge) setBadge(badge, "SETTLED", false);
    const pdf = [...li.querySelectorAll("button")].find((b) => b.textContent.includes("Invoice PDF"));
    if (pdf) pdf.lastChild.textContent = "Receipt PDF";
    ul.className = empty.className.replace(/rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground/, "").trim() + " " + ul.className;
    empty.replaceWith(ul);
  }

  // Sidebar footer
  const ft = [...document.querySelectorAll("p,span,div")].find(
    (e) => e.children.length === 0 && e.textContent.trim() === "Free trial" && !main.contains(e),
  );
  if (ft) {
    ft.textContent = "Max";
    const line = [...ft.parentElement.parentElement.querySelectorAll("p,span,div")].find(
      (e) => e.children.length === 0 && e.textContent.startsWith("Ends on"),
    );
    if (line) line.textContent = "Ends on Magh 16, 2083 BS";
    const footSvg = ft.parentElement.parentElement.querySelector("svg");
    if (footSvg && invoiceIcon) {
      const g = invoiceIcon.cloneNode(true);
      g.setAttribute("class", footSvg.getAttribute("class") || "");
      footSvg.replaceWith(g);
    }
  }
  return "painted";
})();
