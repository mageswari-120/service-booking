import type { LoaderFunctionArgs, MetaFunction } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";

import styles from "./styles.module.css";

/**
 * Public privacy policy at /privacy — the URL for the App Store listing.
 * No auth: merchants read it before installing.
 *
 * SUPPORT_EMAIL (on the host) is shown as the contact address. Unset, the page
 * points to the support contact on the App Store listing instead.
 *
 * Keep it in step with what the app actually stores (prisma/schema.prisma) and
 * the compliance webhooks (webhooks.customers.*, webhooks.shop.redact).
 */
export const loader = async (_args: LoaderFunctionArgs) => {
  return { supportEmail: process.env.SUPPORT_EMAIL?.trim() || null };
};

export const meta: MetaFunction = () => [
  { title: "Privacy policy · Service Booking" },
  { name: "description", content: "How the Service Booking app for Shopify collects, uses and deletes data." },
];

const UPDATED = "17 December 2026";

export default function Privacy() {
  const { supportEmail } = useLoaderData<typeof loader>();
  const contact = supportEmail ? (
    <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
  ) : (
    "the support contact shown on our Shopify App Store listing"
  );

  return (
    <main className={styles.page}>
      <h1>Privacy policy</h1>
      <p className={styles.muted}>Service Booking · Last updated {UPDATED}</p>

      <p>
        Service Booking (&ldquo;the app&rdquo;) is a Shopify app made by WeDesignTech Private Limited
        (&ldquo;we&rdquo;, &ldquo;us&rdquo;). It lets merchants (&ldquo;you&rdquo;) sell appointments,
        classes and other services from their Shopify online store. This policy explains what data the
        app collects when you install it and when your customers book, how we use it, and how it is
        deleted.
      </p>

      <h2>Data we collect</h2>
      <h3>About your store</h3>
      <ul>
        <li>Your shop&rsquo;s myshopify.com domain, timezone and contact email.</li>
        <li>
          The access token Shopify issues when you install the app, and basic details of the staff
          account that opens the app (name, email, locale), as provided by Shopify.
        </li>
        <li>
          What you set up in the app: services and the products they are linked to, opening hours,
          closed days, staff members (names, working hours and days off), and app settings.
        </li>
      </ul>
      <h3>About your customers</h3>
      <ul>
        <li>
          From orders that contain a booking: the customer&rsquo;s name, email address and phone
          number, the order and line item, and the booked date, time, duration, party size and staff
          member.
        </li>
        <li>
          Anything the customer enters in the booking form: answers to questions you add, and a drawn
          signature if you require one.
        </li>
        <li>The customer&rsquo;s timezone, so times in their emails are shown correctly.</li>
        <li>
          While a customer is choosing a time, a temporary hold on that time slot. A hold contains no
          name, email or phone number and expires after a few minutes if the customer does not check
          out.
        </li>
      </ul>
      <p>
        The app does not use cookies or tracking pixels on your storefront, does not collect payment
        card details (payments are handled by Shopify checkout), and does not access your
        customers&rsquo; data for any purpose other than their bookings.
      </p>

      <h2>How we use it</h2>
      <ul>
        <li>To show available times on your storefront and prevent double bookings.</li>
        <li>To create bookings from your orders and show them to you in the Shopify admin.</li>
        <li>
          To send your customers booking emails on your behalf: confirmations, reminders and
          cancellation notices.
        </li>
        <li>To provide support when you contact us, and to keep the app secure and working.</li>
      </ul>
      <p>We do not sell this data, share it with advertisers, or use it to market to your customers.</p>

      <h2>Who processes it</h2>
      <ul>
        <li>
          <strong>Shopify</strong>: the app runs inside your Shopify store and receives data through
          Shopify&rsquo;s APIs and webhooks.
        </li>
        <li>
          <strong>Render</strong> (render.com): hosts the app and its database.
        </li>
        <li>
          <strong>Resend</strong> (resend.com): delivers booking emails. It receives the
          recipient&rsquo;s email address and the email&rsquo;s content.
        </li>
      </ul>
      <p>
        These providers may store data outside your or your customers&rsquo; country. Data is sent
        over encrypted (HTTPS) connections.
      </p>

      <h2>How long we keep it, and deletion</h2>
      <ul>
        <li>
          Booking data is kept while the app is installed, so you can see past and upcoming bookings.
        </li>
        <li>
          When a customer asks to be forgotten, Shopify notifies the app and we remove that
          customer&rsquo;s name, email, phone number, form answers and signature from their bookings.
        </li>
        <li>
          When you uninstall the app, your access token is deleted straight away, and all of your
          store&rsquo;s data (services, staff, bookings and settings) is deleted 48 hours later, when
          Shopify asks us to.
        </li>
        <li>
          When Shopify forwards a customer&rsquo;s request to see their data, we email what we hold
          about them to your store&rsquo;s contact address, so you can answer them.
        </li>
      </ul>

      <h2>Your rights and your customers&rsquo; rights</h2>
      <p>
        You are the controller of your customers&rsquo; data and we process it on your behalf.
        Customers who want to access, correct or delete their data should contact your store; you can
        also contact us and we will help. Depending on where you live (for example under the GDPR or
        CCPA), you may have the right to access, correct, delete or move your own data, and to object
        to how it is used. To use these rights, contact us at {contact}.
      </p>

      <h2>Changes</h2>
      <p>
        If we change this policy, we will publish the new version on this page and update the date at
        the top.
      </p>

      <h2>Contact</h2>
      <p>
        WeDesignTech Private Limited. Questions about this policy or your data: {contact}.
      </p>
    </main>
  );
}
