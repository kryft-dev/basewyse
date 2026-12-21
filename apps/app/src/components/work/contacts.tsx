import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormDialog, TextField } from "#/components/finance/common.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { toast } from "#/ui/toast.tsx";

export type Contact = Awaited<ReturnType<typeof client.contact.get>>;
export type ContactFields = Pick<Contact, "name" | "email" | "title" | "phone">;

export function refreshContacts(queryClient: QueryClient) {
  for (const queryKey of [
    orpc.contact.key(),
    orpc.company.key(),
    orpc.deal.key(),
    orpc.lead.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

export function ContactForm({
  initial,
  title,
  sub,
  submit,
  onClose,
  onSave,
  onToggleActive,
  existing,
  allowCreate = true,
}: {
  initial?: Partial<ContactFields>;
  title: string;
  sub?: string;
  submit: string;
  onClose: () => void;
  onSave: (fields: ContactFields) => Promise<void>;
  onToggleActive?: { active: boolean; toggle: () => Promise<void> };
  existing?: { options: Array<{ id: string; label: string }>; link: (id: string) => Promise<void> };
  allowCreate?: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [titleValue, setTitleValue] = useState(initial?.title ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [confirm, setConfirm] = useState(false);
  const [existingId, setExistingId] = useState("");

  if (confirm && onToggleActive) {
    return (
      <FormDialog
        title={onToggleActive.active ? `Archive ${initial?.name}?` : `Restore ${initial?.name}?`}
        submit={onToggleActive.active ? "Archive contact" : "Restore contact"}
        onClose={() => setConfirm(false)}
        onSubmit={async () => {
          await onToggleActive.toggle();
          onClose();
          return null;
        }}
      >
        <p className="m-0 text-sm text-muted">
          {onToggleActive.active
            ? "Archived contacts remain linked to past work. Portal access is managed in People."
            : "Restoring this contact makes it available for signers and portal invites again."}
        </p>
      </FormDialog>
    );
  }

  return (
    <FormDialog
      title={title}
      sub={sub}
      submit={existingId || !allowCreate ? "Link contact" : submit}
      busy={!allowCreate && !existingId}
      onClose={onClose}
      onSubmit={async () => {
        if (existing && existingId) {
          await existing.link(existingId);
          onClose();
          return null;
        }
        if (!name.trim()) {
          return "Enter the contact’s name.";
        }
        await onSave({
          name: name.trim(),
          email: email.trim() || null,
          title: titleValue.trim(),
          phone: phone.trim(),
        });
        onClose();
        return null;
      }}
    >
      {existing && (existing.options.length > 0 || !allowCreate) && (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
          Company contact
          <select
            className="bw-input"
            value={existingId}
            onChange={(event) => setExistingId(event.target.value)}
            disabled={existing.options.length === 0}
          >
            <option value="">
              {allowCreate ? "Create a contact" : "Choose an existing contact"}
            </option>
            {existing.options.map((one) => (
              <option key={one.id} value={one.id}>
                {one.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {allowCreate && !existingId && (
        <>
          <TextField label="Name" value={name} onChange={setName} maxLength={200} />
          <TextField label="Email" type="email" value={email} onChange={setEmail} maxLength={254} />
          <TextField
            label="Job title"
            value={titleValue}
            onChange={setTitleValue}
            maxLength={120}
          />
          <TextField label="Phone" type="tel" value={phone} onChange={setPhone} maxLength={60} />
        </>
      )}
      {onToggleActive && (
        <div>
          <Button tone="quiet" onClick={() => setConfirm(true)}>
            {onToggleActive.active ? "Archive contact…" : "Restore contact…"}
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

export function CompanyContactForm({
  company,
  contact,
  onClose,
}: {
  company: { id: string; name: string };
  contact?: Contact;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();

  return (
    <ContactForm
      initial={contact}
      title={contact ? `Edit ${contact.name}` : `Add contact at ${company.name}`}
      sub={contact ? undefined : "Send a separate invite when they need portal access."}
      submit={contact ? "Save contact" : "Add contact"}
      onClose={onClose}
      onSave={async (fields) => {
        if (contact) {
          await client.contact.update({ id: contact.id, ...fields });
        } else {
          await client.contact.create({ companyId: company.id, ...fields });
        }
        refreshContacts(queryClient);
        toast(contact ? "Contact saved" : "Contact added");
      }}
      onToggleActive={
        contact && {
          active: contact.active,
          toggle: async () => {
            await client.contact.update({ id: contact.id, active: !contact.active });
            refreshContacts(queryClient);
            toast(contact.active ? "Contact archived" : "Contact restored");
          },
        }
      }
    />
  );
}
