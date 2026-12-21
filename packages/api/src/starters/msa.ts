import type { StarterTemplate } from "./index.ts";

/** A plain master services agreement: the standing terms each statement of work sits under. */
export const msa: StarterTemplate = {
  key: "msa",
  name: "Master services agreement",
  kind: "contract",
  description:
    "Standing terms for all work with a client. Each piece of work is then a statement of work under it.",
  fields: [
    { key: "client", label: "Client", kind: "party", required: true },
    { key: "effective-date", label: "Effective date", kind: "date", required: true },
    {
      key: "governing-law",
      label: "Governing law",
      kind: "text",
      required: true,
      help: "The country or state whose law governs it, such as England and Wales.",
    },
    {
      key: "payment-days",
      label: "Days to pay an invoice",
      kind: "text",
      required: false,
      help: "Defaults to 14.",
    },
    {
      key: "liability-cap",
      label: "Liability cap",
      kind: "money",
      required: false,
      help: "Leave empty to cap liability at the fees paid in the last twelve months.",
    },
    {
      key: "agency-name",
      label: "Agency name",
      kind: "company_fact",
      required: true,
      fact: "name",
    },
  ],
  source: String.raw`#import "/lib/basewyse.typ": *

#let TITLE = "Master Services Agreement"
#let VERSION = "1"

#let render(
  client: (name: "[Client]"),
  effective-date: "[Effective date]",
  governing-law: "[Governing law]",
  payment-days: none,
  liability-cap: none,
  agency-name: "[Agency name]",
) = [
  #show: letterhead.with(title: TITLE)

  This agreement is made on *#effective-date* between #agency-line() (the *Agency*) and
  #party-line(client) (the *Client*).

  = Services
  The Agency will provide the services described in each statement of work (*SOW*) the parties
  sign under this agreement. Each SOW describes the work, its deliverables, its timeline and its
  fees. If a SOW and this agreement disagree, the SOW wins for that work only.

  = Working together
  The Client will give the Agency the access, information and decisions the work needs, on time.
  Delays caused by missing input move the timeline by the same amount. Each party names a contact
  who can make decisions for it.

  = Changes
  Either party may ask to change a SOW. A change takes effect only when both parties agree it in
  writing, with any effect on fees and timeline.

  = Fees and payment
  The Client pays the fees in each SOW. The Agency invoices as the SOW says, and the Client pays
  each invoice within #or-blank(payment-days, blank: "14") days of receiving it. Fees exclude
  taxes, which the Client pays where the law requires. Late amounts may carry interest at the
  rate the governing law allows for late commercial payments.

  = Ownership
  When the Client has paid for a deliverable in full, the Agency assigns to the Client the rights
  it holds in that deliverable. The Agency keeps its tools, know-how and pre-existing material, and
  grants the Client a lasting, non-exclusive licence to use whatever of it a deliverable contains.
  Third-party and open-source components stay under their own licences.

  = Confidentiality
  Each party keeps the other's confidential information secret, uses it only for this agreement,
  and shares it only with people who need it and are bound to the same duty. This does not cover
  information that is public, was already known, or is required by law to be disclosed.

  = Personal data
  Where the Agency handles personal data for the Client, it does so only on the Client's
  instructions and under a data processing addendum the parties sign, where the law asks for one.

  = Warranties
  The Agency will do the work with reasonable skill and care. The Client confirms it has the right
  to give the Agency the material it provides. Nothing else is promised, to the extent the law
  allows.

  = Liability
  Neither party is liable for indirect or consequential loss, or for lost profit. Each party's
  total liability under this agreement is capped at
  #if liability-cap == none [the fees paid in the twelve months before the claim] else [#liability-cap]. These limits do not apply to fraud, to breach of confidentiality, or to
  anything the law does not allow to be limited.

  = Term and ending
  This agreement starts on the effective date and continues until either party ends it with
  thirty days' written notice. Either party may end it at once if the other materially breaches
  it and does not fix the breach within fourteen days of notice. The Client pays for work done up
  to the end. Ownership, confidentiality, liability and payment terms survive.

  = General
  This agreement and its SOWs are the whole agreement on their subject. Neither party may transfer
  it without the other's consent, except to a successor of its business. Notices are in writing,
  by email to each party's contact. This agreement is governed by the law of #governing-law, whose
  courts decide any dispute.

  #signatures(
    (side: "For " + agency-name, name: "", title: ""),
    (side: "For " + client.at("name", default: "the Client"), name: client.at("signatory_name", default: ""), title: client.at("signatory_title", default: "")),
  )
]
`,
};
