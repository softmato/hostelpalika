# Keyword strategy and keyword-to-URL map

Sources: Google autocomplete with `gl=np` (2026-12-07), competitor titles/headings, the queries in
the owner's screenshots. **Search volumes are not included** — no keyword tool access. Priority is
judged from intent, business value and competition, and should be re-ranked with Search Console
impressions after four weeks.

Rule: one primary URL per cluster. Supporting pages link *to* the primary with the cluster's words;
they never target its head term in their own title.

## Keyword-to-URL map

| Cluster | Primary keyword | Supporting / long-tail | Intent | Funnel | Primary URL | Priority |
|---|---|---|---|---|---|---|
| A. Software (head) | hostel management software in Nepal | best hostel management software in Nepal, hostel management system Nepal, hostel software Kathmandu, hostel app Nepal, होस्टल म्यानेजमेन्ट सफ्टवेयर | Commercial | Decision | `/hostel-management-software` | P0 |
| A. Software (variant) | hostel management system | hostel management system Nepal (`/hostel-management-system` 308s to primary) | Commercial | Decision | `/hostel-management-software` | P0 |
| B. Features hub | hostel management features | hostel software features | Commercial | Consideration | `/features` | P1 |
| B. Billing | hostel fee collection software | hostel billing software, hostel rent software, automatic hostel billing | Commercial | Consideration | `/features/fee-collection-billing` | P1 |
| B. Residents & rooms | resident management system | room and bed management, hostel admission | Commercial | Consideration | `/features/resident-room-management` | P2 |
| B. Food | hostel mess management | hostel food menu software | Commercial | Consideration | `/features/mess-food-management` | P2 |
| B. Safety | hostel attendance system | night attendance app, hostel SOS | Commercial | Consideration | `/features/attendance-safety` | P2 |
| B. Parents | parent portal for hostels | hostel parent app | Commercial | Consideration | `/features/parent-portal` | P2 |
| B. Reports | hostel accounting software Nepal | hostel reports, hostel expense tracking | Commercial | Consideration | `/features/reports-analytics` | P2 |
| C. Pricing | hostel management software price Nepal | hostel software cost, hostel management system pricing | Transactional | Decision | `/plans-pricing` | P1 |
| C. Sign-up | list your hostel | register hostel online Nepal | Transactional | Decision | `/register-hostel` | P1 |
| D. Buyer's guide | how to choose hostel management software | hostel software checklist | Commercial investigation | Consideration | `/blog/choose-hostel-management-software-nepal` | P1 |
| D. Rent collection | collect hostel rent eSewa Khalti | hostel fee online payment Nepal | Problem | Awareness | `/blog/collect-hostel-rent-esewa-khalti` | P1 |
| D. BS billing | hostel billing Nepali calendar | hostel fee structure, monthly hostel billing | Problem | Awareness | `/blog/hostel-billing-bikram-sambat-months` | P2 |
| D. Branches | manage multiple hostels | hostel branches software | Problem | Consideration | `/blog/manage-multiple-hostel-branches` | P2 |
| D. Operations | how to manage a hostel | how to run a hostel business, how to run a hostel for students | Informational | Awareness | `/blog/how-to-manage-a-hostel-in-nepal` | P2 |
| G. Comparison | hostel management software vs Excel | hostel Excel template alternative | Comparison | Consideration | `/vs/excel-spreadsheets` | P2 |
| G. Comparison | hostel register book vs software | — | Comparison | Consideration | `/vs/paper-register` | P3 |
| Roles | hostel software for owners / wardens | warden app, hostel resident app | Commercial | Consideration | `/for/{owners,wardens,cooks,residents,parents}` | P2 |
| F. Local (finder) | hostels in Kathmandu | hostel in Kathmandu for boys/girls/students, hostel in Baneshwor/Putalisadak/Thamel, best hostel in Kathmandu | Local | Decision | `/hostels/in/kathmandu` (+ area, type pages) | P0 (finder side) |
| F. Local (finder) | hostels in Nepal | best hostels in Nepal, boys hostel Nepal, girls hostel Nepal | Local | Decision | `/hostels` | P0 (finder side) |
| F. Near | hostel near {college} | hostels near Putalisadak colleges | Local | Decision | `/hostels/near/{college}` | P1 |
| I. Brand | hostelpalika | Hostel Palika, PalikaHostel, hostelpalika app | Navigational | — | `/` | P0 |
| J. Questions | what is a hostel management system | is hostel software better than Excel, can I manage my hostel from anywhere | Question | Awareness | FAQ on `/hostel-management-software` | P1 |

## Cannibalisation watch

- Features have no pages of their own since 2026-12-26: `/features/<slug>` and
  `/plans-pricing/<service>` redirect to `/features#<slug>`. The billing, rooms, food, attendance,
  parent and accounting terms above now belong to `/features` and to a guide each under `/blog`.
- Home vs pillar: home title leads with "Hostels in Nepal" (finder) and mentions the software;
  the pillar owns "hostel management software". Keep it that way.
- Guides never use "hostel management software" as their title's head term except the buyer's
  guide, which is framed as "how to choose" (investigation, not the product).

## Not targeted, on purpose

India-government hostel portals ("hostel management system samaj kalyan", "swadhar"), student
project queries ("hostel management system project"), tourist hostels ("hostel in Thamel for
tourists") — wrong audience; ranking for them would only add bounces.
