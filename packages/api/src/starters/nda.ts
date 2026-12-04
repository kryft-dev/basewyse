import type { StarterTemplate } from "./index.ts";

/** A mutual non-disclosure agreement, for talks before any work is agreed. */
export const nda: StarterTemplate = {
  key: "nda",
  name: "Mutual NDA",
  kind: "nda",
  description: "Both sides keep what they share secret while they talk about working together.",
  fields: [
    { key: "counterparty", label: "Other party", kind: "party", required: true },
    { key: "effective-date", label: "Effective date", kind: "date", required: true },
    {
      key: "purpose",
      label: "Purpose",
      kind: "text",
      required: true,
      help: "Why information is shared, such as: discussing a website rebuild.",
    },
    {
      key: "years",
      label: "Years it lasts",
      kind: "text",
      required: false,
      help: "Defaults to 2.",
    },
    { key: "governing-law", label: "Governing law", kind: "text", required: true },
  ],
  source: String.raw`#import "/lib/basewyse.typ": *

#let TITLE = "Mutual Non-Disclosure Agreement"
#let VERSION = "1"

#let render(
  counterparty: (name: "[Other party]"),
  effective-date: "[Effective date]",
  purpose: "[Purpose]",
  years: none,
  governing-law: "[Governing law]",
) = [
  #show: letterhead.with(title: TITLE)

  This agreement is made on *#effective-date* between #agency-line() and
  #party-line(counterparty). Each is a *party*; the one sharing information is the *discloser* and
  the one receiving it the *recipient*.

  = Purpose
  The parties will share information to #purpose (the *Purpose*), and for nothing else.

  = Confidential information
  Confidential information is anything a discloser shares for the Purpose that is marked
  confidential or that a reasonable person would see as confidential, in any form. It does not
  include information that is or becomes public through no fault of the recipient, that the
  recipient already had or develops on its own, or that it receives lawfully from someone else.

  = Duties
  The recipient keeps confidential information secret with at least the care it gives its own,
  uses it only for the Purpose, and shares it only with its people and advisers who need it and
  are bound by the same duty. It may disclose what a law or court requires, telling the discloser
  first where it lawfully can.

  = Return
  When the discloser asks, the recipient returns or destroys the confidential information, except
  copies the law requires it to keep or that sit in routine backups, which stay confidential.

  = No other rights
  Sharing information gives no licence or other right in it, and neither party has to enter into
  any further agreement.

  = How long it lasts
  This agreement covers information shared in the #or-blank(years, blank: "2") years after the
  effective date, and the duties last for that period and the same again after it. Trade secrets
  stay protected for as long as they are trade secrets.

  = General
  Either party may seek an injunction to stop a breach, besides any other remedy. This agreement is
  governed by the law of #governing-law, whose courts decide any dispute.

  #signatures(
    (side: "For the Agency", name: "", title: ""),
    (side: "For " + counterparty.at("name", default: "the other party"), name: counterparty.at("signatory_name", default: ""), title: counterparty.at("signatory_title", default: "")),
  )
]
`,
};
