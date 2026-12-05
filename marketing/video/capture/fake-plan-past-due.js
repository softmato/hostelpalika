// Ch 58 (web): paint the demo hostel's Plan billing page as it renders the day
// after a bought Max monthly period ended unpaid (what `dev demo plan-past-due`
// would leave). DOM only, in this tab; a reload puts the real page back.
// From the code: Go state.go daysLeftThrough → 0, status PAST_DUE + dueBy
// (lifecycle.go MarkPastDue); billing page PlanCard expired/expiring branches,
// PayPlanButton in the card; portal-shell planLine "Rs N due by …".
// Renewal numbers are made up: INV-2083/84-000061 · SUB-0002-794D.
(() => {
  const main = document.querySelector("main");
  const leaf = (root, text) => [...root.querySelectorAll("p,span,div,button,h2,h3")].find((e) => e.children.length === 0 && e.textContent.trim() === text);
  const badgeOf = (root, text) => [...root.querySelectorAll("span,div")].find((e) => e.textContent.trim().toUpperCase() === text && e.className.includes("border"));
  const ok = (el) => (el.className = el.className.replace(/border-warning\/40 bg-warning\/10 text-warning/, "border-success/40 bg-success/10 text-success"));
  const WARN = "Balance due by Mangsir 14, 2083 BS";

  // Plan card
  const head = leaf(main, "Current plan");
  const card = head.closest("section");
  card.className = card.className.replace("border-border bg-surface", "border-warning/40 bg-warning/5");
  const name = head.nextElementSibling;
  name.innerHTML = 'Max<span class="font-normal text-muted-foreground"> · Monthly</span>';
  const badges = name.nextElementSibling;
  const active = badgeOf(badges, "ACTIVE");
  if (active) active.textContent = "past due";
  if (!badges.querySelector(".price-fake")) badges.insertAdjacentHTML("beforeend", '<span class="price-fake text-xs text-muted-foreground">NPR 2,499 per cycle</span>');
  const days = leaf(card, "35");
  if (days) { days.textContent = "0"; days.className = days.className.replace("text-foreground", "text-warning"); }
  const until = [...card.querySelectorAll("span")].find((e) => e.textContent.trim().startsWith("Paid until"));
  if (until) {
    until.className = "font-semibold text-warning";
    until.textContent = "This plan has reached the end of its paid period.";
    until.insertAdjacentHTML("afterend", `<span class="font-semibold text-warning">${WARN}</span>`);
  }

  // Invoices: the renewal on top (OPEN), the bought one below (PAID)
  const renewal = main.querySelector("ul > li");
  const invoiceIcon = renewal.firstElementChild.querySelector("svg");
  head.parentElement.previousElementSibling.querySelector("svg")?.replaceWith(invoiceIcon.cloneNode(true));
  const rowPay = [...renewal.querySelectorAll("button,a")].find((b) => b.textContent.trim().startsWith("Pay "));
  const paid = renewal.cloneNode(true);
  const ps = renewal.querySelectorAll("p");
  ps[1].textContent = "INV-2083/84-000061 · SUB-0002-794D";
  [...paid.querySelectorAll("p")].find((p) => p.textContent.includes("outstanding"))?.remove();
  [...paid.querySelectorAll("button,a")].find((b) => b.textContent.trim().startsWith("Pay "))?.remove();
  const pb = badgeOf(paid, "OPEN");
  if (pb) { pb.textContent = "paid"; ok(pb); }
  renewal.after(paid);
  // Not running: the Pay button moves from the row into the plan card.
  const seePlans = [...card.querySelectorAll("a")].find((a) => a.textContent.includes("See plans"));
  if (rowPay && seePlans) {
    rowPay.className = rowPay.className.replace("px-3 py-1.5", "h-9 px-3.5");
    seePlans.before(rowPay);
  }

  // Receipts: the settled Fonepay payment of the bought month
  const empty = [...main.querySelectorAll("p")].find((p) => p.textContent.includes("No payment has been received"));
  if (empty) {
    const ul = paid.parentElement.cloneNode(false);
    const li = paid.cloneNode(true);
    ul.append(li);
    const mark = li.firstElementChild;
    mark.className = mark.className.replace("bg-brand-teal/10 text-brand-teal", "bg-success/10 text-success");
    const glyph = empty.parentElement.querySelector("svg");
    if (glyph) { const g = glyph.cloneNode(true); g.setAttribute("class", (g.getAttribute("class") || "").replace("size-4", "size-5")); mark.querySelector("svg").replaceWith(g); }
    const rp = li.querySelectorAll("p");
    rp[0].textContent = "Fonepay"; rp[1].textContent = "SRC-0001-794D"; rp[2].textContent = "Mangsir 11, 2083 BS · ref FP7K29X4"; rp[3].textContent = "NPR 2,499";
    const b = badgeOf(li, "PAID");
    if (b) b.textContent = "settled";
    const pdf = [...li.querySelectorAll("button")].find((x) => x.textContent.includes("Invoice PDF"));
    if (pdf) pdf.lastChild.textContent = "Receipt PDF";
    ul.className = "mt-3 space-y-3";
    empty.replaceWith(ul);
  }

  // Sidebar footer
  const ft = [...document.querySelectorAll("p,span,div")].find((e) => e.children.length === 0 && e.textContent.trim() === "Free trial" && !main.contains(e));
  if (ft) {
    ft.textContent = "Max";
    const line = [...ft.parentElement.parentElement.querySelectorAll("p,span,div")].find((e) => e.children.length === 0 && e.textContent.startsWith("Ends on"));
    if (line) { line.textContent = "Rs 2,499 due by Mangsir 14, 2083 BS"; line.className = line.className.replace("text-muted-foreground", "text-warning"); }
    const fs = ft.parentElement.parentElement.querySelector("svg");
    if (fs) { const g = invoiceIcon.cloneNode(true); g.setAttribute("class", fs.getAttribute("class") || ""); fs.replaceWith(g); }
  }
  return "painted";
})();
