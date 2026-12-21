-- Grant signing only to the unchanged CEO preset. Older migrations store permissions in
-- alphabetical order, so compare the full set without relying on array order.
WITH previous_preset AS (
  SELECT ARRAY[
    'workspace.settings', 'workspace.billing', 'workspace.export', 'audit.view',
    'integrations.manage', 'people.view', 'people.invite.staff', 'people.invite.client',
    'people.remove', 'roles.manage', 'company.view.all', 'company.manage.all',
    'contact.view.all', 'contact.manage', 'party.tax.view', 'party.tax.manage',
    'party.identity.view', 'party.identity.manage', 'deal.view.own', 'deal.view.all',
    'deal.manage.own', 'deal.manage.all', 'deal.win', 'deal.lose', 'deal.reassign',
    'pipeline.configure', 'proposal.create', 'proposal.send', 'sales.reports.view.own',
    'sales.reports.view.all', 'targets.manage', 'project.view.project',
    'project.view.all', 'project.create', 'project.manage.project', 'project.manage.all',
    'project.budget.view', 'milestone.manage', 'task.view.own', 'task.view.project',
    'task.view.all', 'task.manage.own', 'task.manage.project', 'task.manage.all',
    'task.assign', 'task.client_visible', 'time.log.own', 'time.view.project',
    'time.view.all', 'time.approve', 'file.view.project', 'file.view.all', 'file.upload',
    'file.share_client', 'channel.create', 'channel.manage', 'message.moderate',
    'invoice.view.project', 'invoice.view.all', 'invoice.create', 'invoice.send',
    'invoice.void', 'payment.record', 'payment.fees.record', 'receivable.writeoff',
    'ledger.view', 'ledger.view.equity', 'reports.financial.view', 'reports.export',
    'budget.manage', 'funds.manage', 'expense.submit.own', 'expense.view.own',
    'expense.view.project', 'expense.view.all', 'expense.approve', 'vendor_bill.manage',
    'earnings.view.own', 'earnings.view.all', 'payrule.manage', 'commission.view.own',
    'commission.view.all', 'commission.approve', 'document.view.own',
    'document.view.project', 'document.view.all', 'document.create', 'document.send',
    'document.void', 'document.review', 'template.manage', 'records.view',
    'records.manage', 'lead.view.own', 'lead.view.all', 'lead.manage.own',
    'lead.manage.all', 'lead.assign', 'outreach.log.own', 'outreach.view.own',
    'outreach.view.all', 'production.view.project', 'production.view.all',
    'production.manage', 'brandkit.manage', 'asset.upload', 'asset.library.manage',
    'render.run', 'approval.request', 'approval.decide'
  ]::text[] AS permissions
)
UPDATE "role" AS r
SET "permissions" = array_append(r."permissions", 'document.sign_on_behalf'),
    "updated_at" = now()
FROM previous_preset AS p
WHERE r."preset" = 'ceo'
  AND NOT r."client"
  AND r."name" = 'CEO'
  AND r."description" = 'Runs the agency: everything except posting to the books and closing months.'
  AND cardinality(r."permissions") = cardinality(p.permissions)
  AND r."permissions" @> p.permissions;
