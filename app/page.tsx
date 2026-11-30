import type { Metadata } from "next";
import { SITE_ORIGIN } from "@/lib/site";
import HomePage from "./HomePage";

const name = "Until Tomorrow";
const title = "Until Tomorrow | Create a Digital Time Capsule";
const description =
  "Create digital time capsules with photos, videos, and messages. Invite friends and family to contribute, save memories, and unlock them on a future date.";
const url = SITE_ORIGIN + "/";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, siteName: name, type: "website" },
  twitter: { title, description },
};

const website = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name,
  url,
  description,
};

export default function Page() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(website).replace(/</g, "\u003c") }}
      />
      <HomePage />
    </>
  );
}
