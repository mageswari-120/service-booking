# App Store listing: answers, field by field

Order follows the English listing form in the Partner Dashboard. Character counts are checked against each field's limit.

## Basic app information
1. **App name:** `Service Booking` (capitalise it; it should match the app config name).
2. **App icon:** upload `docs/app-store/app-icon-1200.png` in the Dev Dashboard → Settings → App icon → Upload icon.
3. **App category → Primary category:** Select the booking / appointments category (under Selling products). No secondary category.
4. **Languages:** English only (the storefront widget ships only `en.default.json`).

## App store listing content
5. **App introduction** (89/100):
   Let customers book appointments, classes and add-on services right on your product pages.
6. **App details** (455/500):
   Service Booking turns any product into a bookable service. Customers pick a date, time, staff member and party size on the product page, then pay through your normal cart and checkout, so your theme, payments and discounts keep working. You can also offer a service as an add-on to a regular product. Time slots are held while customers check out to prevent double bookings, and you manage services, staff and bookings from one page in your Shopify admin.
7. **Features** (5, each ≤ 80):
   1. Booking calendar on product pages, shown as a popup or on the page
   2. Offer a service as an add-on to any regular product in the same cart
   3. Staff choice, party size and per-slot capacity for classes and groups
   4. Time slots held during checkout to prevent double bookings
   5. Booking details in the cart and confirmation emails to customers
8. **Demo store URL:** leave empty while highvariant-test1 is password protected (merchants can't open it).
9. **Feature media:** choose **Image**, 1600 × 900 PNG/JPG. (Or a YouTube video under 3 minutes.)
10. **Desktop screenshots:** 3–6 images, 1600 × 900, no browser bars. Suggested, with alt text:
    1. `Booking calendar on a product page` – Rooftop Yoga with dates and times
    2. `Pick a stylist and add-ons` – Signature Cut popup
    3. `Appointment details in the cart` – cart drawer
    4. `Services list in the admin` – app Services page
    5. `Bookings list in the admin` – app Bookings page
11. **Integrations:** leave empty.
12. **Support:** Support email address → your team's support inbox. Portal and phone optional.
13. **Resources → Privacy policy URL:** `https://service-booking-eyd4.onrender.com/privacy` (live once main is deployed to Render; set SUPPORT_EMAIL on Render so the page shows your contact address).

## Pricing details
14. **Plans:** click **Manage** and add one **public** plan: name `Free`, price $0, features e.g. "Unlimited services, staff and bookings". The app does not charge (no Billing API code).
15. **Pricing URL:** leave empty.
16. **"I have approval to charge outside the Billing API":** leave unticked.

## App discovery content
17. **App card subtitle** (51/62): Appointment and class booking on your product pages
18. **Search terms** (max 5, each ≤ 20): `appointment booking`, `booking calendar`, `class booking`, `scheduling`, `service booking`
19. **Web search → Title tag** (50/60): Service Booking: Appointments, Classes and Add-ons
20. **Web search → Meta description** (140/160): Add a booking calendar to your product pages. Customers choose a date, time and staff member, then pay through your normal Shopify checkout.

## Install requirements
21. **Sales channel:** select **My app requires** → tick **Shopify Online Store** only (it uses a theme app extension).
22. **Geographic requirements:** leave all unticked.

## Tracking information
23. Google Analytics, Google remarketing, Facebook Pixel: leave all empty.

## Contact information
24. **Merchant review email:** a team inbox that should get review notifications.
25. **App submission email:** the inbox that will talk to the review team. Allowlist noreply@shopify.com.

## App testing information
26. **Test account:** tick **My app doesn't require an account to use it** (Shopify login only). Leave the login fields empty.
27. **Testing instructions:** paste `docs/app-store/testing-instructions.txt` (≈2,150/2,800) and put the real storefront password in place of `<STOREFRONT PASSWORD>`.
28. **Screencast URL:** recommended. Record 3–8 minutes on highvariant-test1: install/Services page → New service → Add widget to theme → book on the storefront → test checkout → booking in Bookings. Upload unlisted to YouTube. Don't show passwords in the video.

## Before you click Submit
- Turn on test payments on highvariant-test1 (Settings → Payments → Bogus Gateway) and place one test order.
- Protected customer data shows **Draft** in the Dev Dashboard: open Manage and submit it.
- Wake the Render server (open https://service-booking-eyd4.onrender.com) just before the automated checks.
