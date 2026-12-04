// The starter templates' shared Typst: `lib/basewyse.typ`, added to a workspace's template files
// with the starters. Written for Basewyse; agencies change it or bring their own `lib/`.
export const STARTER_LIB_PATH = "lib/basewyse.typ";

export const STARTER_LIB = String.raw`// Basewyse starter library: letterhead, parties and signature blocks.
// Company facts come from /data/company.yaml, which Basewyse writes from Records → Legal profile,
// as the profile stood on the document's date.

#let company = yaml("/data/company.yaml")

#let fact(key, default: "") = {
  let value = company
  for part in key.split(".") {
    if type(value) == dictionary and part in value { value = value.at(part) } else { return default }
  }
  if value == none { default } else { value }
}

// One line of an address dictionary, or the string as it is.
#let address-line(address) = {
  if type(address) == dictionary {
    ("premises", "building", "street", "locality", "city", "province", "postal_code", "country")
      .filter(k => k in address and address.at(k) not in (none, ""))
      .map(k => str(address.at(k)))
      .join(", ")
  } else if address == none { "" } else { str(address) }
}

#let accent = rgb("#141416")
#let muted = rgb("#6b6b73")

// The page every starter document is set on.
#let letterhead(title: "", body) = {
  set document(title: title)
  set page(
    paper: "a4",
    margin: (x: 22mm, top: 26mm, bottom: 24mm),
    header: context {
      if counter(page).get().first() > 1 {
        set text(8pt, fill: muted)
        fact("name") + h(1fr) + title
      }
    },
    footer: context {
      set text(8pt, fill: muted)
      fact("name")
      h(1fr)
      counter(page).display("1 / 1", both: true)
    },
  )
  set text(font: "Libertinus Serif", size: 10.5pt, lang: "en")
  set par(justify: true, leading: 0.62em, spacing: 1.05em)
  set heading(numbering: "1.")
  show heading.where(level: 1): it => {
    set text(11pt, weight: "bold")
    block(above: 1.4em, below: 0.7em, it)
  }

  block(width: 100%, inset: (bottom: 6mm), stroke: (bottom: 0.6pt + accent))[
    #text(15pt, weight: "bold", fact("name", default: "[Agency name]")) \
    #text(8.5pt, fill: muted)[
      #address-line(fact("registered_office", default: fact("address")))
      #if fact("email") != "" [ · #fact("email")]
      #if fact("website") != "" [ · #fact("website")]
    ]
  ]
  v(4mm)
  align(center, text(16pt, weight: "bold", title))
  v(4mm)
  body
}

// "Party name, of address (country)" for the recitals.
#let party-line(party) = {
  let name = party.at("name", default: "[Party]")
  let address = address-line(party.at("address", default: none))
  let country = party.at("country_name", default: party.at("country", default: ""))
  strong(name)
  if address != "" [, of #address]
  if country not in (none, "") and not address.contains(str(country)) [ (#country)]
}

// The agency's own line for the recitals.
#let agency-line() = {
  strong(fact("name", default: "[Agency name]"))
  let address = address-line(fact("registered_office", default: fact("address")))
  if address != "" [, of #address]
}

// Signature lines, one per signer. The record of who signed, when and from where is added by
// Basewyse as the last page once every signer has signed.
#let signatures(..signers) = {
  v(8mm)
  block(breakable: false)[
    #grid(
      columns: (1fr, 1fr),
      column-gutter: 12mm,
      row-gutter: 12mm,
      ..signers.pos().map(s => [
        #text(9pt, fill: muted, upper(s.at("side", default: "")))
        #v(12mm)
        #line(length: 100%, stroke: 0.5pt)
        #s.at("name", default: "")
        #if s.at("title", default: "") != "" [ \ #text(9pt, fill: muted, s.title)]
      ]),
    )
  ]
}

// An amount written out, or the placeholder Basewyse passes for an empty field.
#let or-blank(value, blank: "[to be agreed]") = if value == none or value == "" { blank } else { value }
`;
