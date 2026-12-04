import type { StarterTemplate } from "./index.ts";

/** An independent contractor agreement: someone outside the agency doing work for it. */
export const contractor: StarterTemplate = {
  key: "contractor_agreement",
  name: "Contractor agreement",
  kind: "contract",
  description:
    "An independent contractor doing work for the agency: services, pay, ownership of the work and confidentiality.",
  fields: [
    { key: "contractor", label: "Contractor", kind: "party", required: true },
    { key: "effective-date", label: "Effective date", kind: "date", required: true },
    { key: "services", label: "Services", kind: "rich_text", required: true },
    { key: "rate", label: "Rate", kind: "money", required: true },
    {
      key: "rate-basis",
      label: "Rate per",
      kind: "text",
      required: true,
      help: "Such as: hour, day, month, or the whole engagement.",
    },
    {
      key: "notice-days",
      label: "Days of notice to end it",
      kind: "text",
      required: false,
      help: "Defaults to 14.",
    },
    { key: "governing-law", label: "Governing law", kind: "text", required: true },
  ],
  source: String.raw`#import "/lib/basewyse.typ": *

#let TITLE = "Independent Contractor Agreement"
#let VERSION = "1"

#let render(
  contractor: (name: "[Contractor]"),
  effective-date: "[Effective date]",
  services: [\[Services\]],
  rate: "[Rate]",
  rate-basis: "[basis]",
  notice-days: none,
  governing-law: "[Governing law]",
) = [
  #show: letterhead.with(title: TITLE)

  This agreement is made on *#effective-date* between #agency-line() (the *Agency*) and
  #party-line(contractor) (the *Contractor*).

  = Services
  The Contractor will provide these services to the Agency and, through it, to the Agency's
  clients:

  #services

  The Contractor decides how and when to do the work, using its own equipment, and meets the
  deadlines and quality the Agency asks for each assignment.

  = Independence
  The Contractor is independent, not an employee, partner or agent of the Agency. It is
  responsible for its own taxes, insurance and registrations, and may work for others where that
  does not conflict with this agreement. It may not bind the Agency to anything.

  = Pay
  The Agency pays the Contractor *#rate* per #rate-basis for services accepted, against an invoice
  or statement each month. The Agency may withhold tax where the law requires it and gives the
  Contractor a record of what it withheld. Expenses are paid only when agreed in advance.

  = Ownership of the work
  Everything the Contractor makes for the Agency belongs to the Agency once made, and the
  Contractor assigns it all rights in it, and waives moral rights where the law allows. The
  Contractor will sign whatever else is needed to confirm this. Its own pre-existing tools stay its
  own, under a lasting, free licence to the Agency and its clients to use them in the work.

  = Confidentiality and data
  The Contractor keeps the Agency's and its clients' information secret, during and after this
  agreement, uses it only for the services, and returns or deletes it when the work ends. It handles
  personal data only as the Agency instructs and keeps it secure.

  = Clients
  For twelve months after this agreement ends, the Contractor will not take work directly from a
  client it was introduced to through the Agency without the Agency's written consent.

  = Ending
  Either party may end this agreement with #or-blank(notice-days, blank: "14") days' written
  notice, or at once for a material breach not fixed within seven days of notice. The Agency pays
  for services accepted up to the end. Ownership, confidentiality and the client terms survive.

  = General
  This is the whole agreement on its subject and changes only in writing signed by both. The
  Contractor may not pass the work to someone else without the Agency's consent. It is governed by
  the law of #governing-law, whose courts decide any dispute.

  #signatures(
    (side: "For the Agency", name: "", title: ""),
    (side: "The Contractor", name: contractor.at("name", default: ""), title: ""),
  )
]
`,
};
