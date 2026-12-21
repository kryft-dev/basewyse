import type { StarterTemplate } from "./index.ts";

/** A statement of work: one piece of work under the master services agreement. */
export const sow: StarterTemplate = {
  key: "sow",
  name: "Statement of work",
  kind: "sow",
  description:
    "One piece of work under the master services agreement: scope, deliverables, timeline and fee. A proposal becomes one when the deal is won.",
  fields: [
    { key: "client", label: "Client", kind: "party", required: true },
    { key: "effective-date", label: "Effective date", kind: "date", required: true },
    { key: "project-name", label: "Project", kind: "text", required: true },
    { key: "scope", label: "Scope", kind: "rich_text", required: true },
    { key: "deliverables", label: "Deliverables", kind: "rich_text", required: true },
    { key: "start-date", label: "Start", kind: "date", required: false },
    { key: "end-date", label: "Expected finish", kind: "date", required: false },
    { key: "fee", label: "Fee", kind: "money", required: true },
    {
      key: "payment-schedule",
      label: "Payment schedule",
      kind: "rich_text",
      required: false,
      help: "Such as: 50% on signing, 50% on delivery. Defaults to that.",
    },
    {
      key: "msa-date",
      label: "Date of the master services agreement",
      kind: "date",
      required: false,
    },
  ],
  source: String.raw`#import "/lib/basewyse.typ": *

#let TITLE = "Statement of Work"
#let VERSION = "1"

#let render(
  client: (name: "[Client]"),
  effective-date: "[Effective date]",
  project-name: "[Project]",
  scope: [\[Scope\]],
  deliverables: [\[Deliverables\]],
  start-date: none,
  end-date: none,
  fee: "[Fee]",
  payment-schedule: none,
  msa-date: none,
) = [
  #show: letterhead.with(title: TITLE + ": " + project-name)

  This statement of work is made on *#effective-date* between #agency-line() (the *Agency*) and
  #party-line(client) (the *Client*), under the master services agreement between them
  #if msa-date != none [dated #msa-date] (the *Agreement*). Words defined in the Agreement mean
  the same here.

  = Scope
  #scope

  = Deliverables
  #deliverables

  = Timeline
  #if start-date == none and end-date == none [
    The parties will agree the timeline in writing when the work starts.
  ] else [
    Work starts #or-blank(start-date, blank: "when this SOW is signed") and is expected to finish
    #or-blank(end-date, blank: "as the parties agree"). The timeline moves with any delay in the
    Client's input, as the Agreement says.
  ]

  = Fee
  The fee for this work is *#fee*, excluding taxes.

  #if payment-schedule == none [
    The Agency invoices half of the fee when this SOW is signed and the rest on delivery.
  ] else [#payment-schedule]

  = Acceptance
  The Client reviews each deliverable within ten working days of delivery and either accepts it or
  lists, in writing, where it falls short of this SOW. The Agency fixes those points and delivers
  again. A deliverable the Client uses in its business, or does not comment on in time, is
  accepted.

  = Changes
  Work outside this scope is a change, agreed in writing under the Agreement before it starts.

  #signatures(
    (side: "For the Agency", name: "", title: ""),
    (side: "For " + client.at("name", default: "the Client"), name: client.at("signatory_name", default: ""), title: client.at("signatory_title", default: "")),
  )
]
`,
};
