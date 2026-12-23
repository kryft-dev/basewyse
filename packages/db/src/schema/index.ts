// Tables land here as the domain is built. See CONTEXT.md for the words they use.
// Every workspace table carries workspace_id and a row-level security policy for the app role (see rls.ts).
import { membershipRole, role } from "./access.ts";
import { account, invitation, membership, user, workspace } from "./auth.ts";
import { clientRequest, clientRequestPrivate, clientRequestReminder } from "./client-requests.ts";
import {
  channel,
  channelKind,
  channelMember,
  channelRead,
  clientAsk,
  message,
  messageAttachment,
  messageMention,
  threadRead,
} from "./chat.ts";
import { commissionAttributionDecision, payRule } from "./commission.ts";
import { contact } from "./contacts.ts";
import { deal } from "./deal.ts";
import { expense, expenseLine, subscription, vendorBill } from "./expenses.ts";
import { invoiceCheckout, invoiceCheckoutRefund } from "./invoice-checkout.ts";
import {
  document,
  documentComment,
  documentReminder,
  documentEvent,
  documentSignature,
  documentSigner,
  documentStatus,
  documentVersion,
  reviewFlag,
  signerSide,
  signMethod,
  versionKind,
} from "./documents.ts";
import {
  accountKind,
  invoice,
  invoiceDelivery,
  invoiceFirstView,
  invoiceLine,
  invoiceReminder,
  invoiceSequence,
  invoiceStatus,
  journalEntry,
  journalLine,
  ledgerAccount,
  ledgerBalance,
  legKind,
  payment,
  paymentLeg,
  paymentMethod,
} from "./money.ts";
import {
  entryReceipt,
  entrySequence,
  financeSettings,
  fxRate,
  periodEvent,
  periodLock,
  revenueTarget,
} from "./finance.ts";
import { auditEvent, partyRestricted, restrictedKind } from "./parties.ts";
import { projectFile, projectMilestone, projectMilestoneKind } from "./project-delivery.ts";
import {
  company,
  partyKind,
  programme,
  project,
  projectHealth,
  projectMember,
  projectRole,
  projectStatus,
  projectType,
  projectUpdate,
} from "./project.ts";
import {
  factCategory,
  policy,
  policyAck,
  policyVersion,
  recordCategory,
  recordFact,
  recordFile,
  resolution,
  resolutionLink,
} from "./records.ts";
import {
  approval,
  approvalKind,
  approvalStatus,
  asset,
  assetKind,
  brandKit,
  deliverable,
  production,
  productionFormat,
  productionStage,
  projectCost,
  renderKind,
  renderRunArchive,
  renderStatus,
} from "./production.ts";
import { bankStatementMatch, bankStatementRow } from "./reconciliation.ts";
import { lead, leadBrief, outreachTouch, salesSettings } from "./outreach.ts";
import { dealStageLog, lostReason, pipelineStage, salesSource } from "./sales.ts";
import { task, taskAssignee, taskSequence, taskStatus } from "./task.ts";
import { template, templateFile, templateKind, templateVersion } from "./templates.ts";

export * from "./access.ts";
export * from "./auth.ts";
export * from "./chat.ts";
export * from "./client-requests.ts";
export * from "./commission.ts";
export * from "./contacts.ts";
export * from "./deal.ts";
export * from "./documents.ts";
export * from "./expenses.ts";
export * from "./finance.ts";
export * from "./invoice-checkout.ts";
export * from "./money.ts";
export * from "./parties.ts";
export * from "./production.ts";
export * from "./project-delivery.ts";
export * from "./project.ts";
export * from "./rls.ts";
export * from "./reconciliation.ts";
export * from "./records.ts";
export * from "./outreach.ts";
export * from "./sales.ts";
export * from "./task.ts";
export * from "./templates.ts";

export const schema = {
  user,
  account,
  workspace,
  membership,
  invitation,
  contact,
  role,
  membershipRole,
  company,
  partyKind,
  partyRestricted,
  restrictedKind,
  auditEvent,
  programme,
  project,
  projectHealth,
  projectMember,
  projectRole,
  projectStatus,
  projectType,
  projectUpdate,
  projectFile,
  projectMilestone,
  projectMilestoneKind,
  production,
  productionFormat,
  productionStage,
  deliverable,
  brandKit,
  asset,
  assetKind,
  renderRunArchive,
  renderKind,
  renderStatus,
  projectCost,
  approval,
  approvalKind,
  approvalStatus,
  task,
  taskAssignee,
  taskSequence,
  taskStatus,
  deal,
  pipelineStage,
  lostReason,
  dealStageLog,
  salesSource,
  salesSettings,
  lead,
  outreachTouch,
  leadBrief,
  payRule,
  commissionAttributionDecision,
  channel,
  channelKind,
  channelMember,
  channelRead,
  clientAsk,
  clientRequest,
  clientRequestPrivate,
  clientRequestReminder,
  message,
  messageMention,
  messageAttachment,
  threadRead,
  ledgerAccount,
  accountKind,
  journalEntry,
  journalLine,
  ledgerBalance,
  bankStatementRow,
  bankStatementMatch,
  invoice,
  invoiceDelivery,
  invoiceFirstView,
  invoiceCheckout,
  invoiceCheckoutRefund,
  invoiceLine,
  invoiceReminder,
  invoiceSequence,
  invoiceStatus,
  payment,
  paymentMethod,
  paymentLeg,
  legKind,
  financeSettings,
  fxRate,
  entrySequence,
  periodLock,
  periodEvent,
  entryReceipt,
  revenueTarget,
  expense,
  expenseLine,
  vendorBill,
  subscription,
  template,
  templateFile,
  templateKind,
  templateVersion,
  document,
  documentComment,
  documentReminder,
  documentEvent,
  documentSignature,
  documentSigner,
  documentStatus,
  documentVersion,
  reviewFlag,
  signerSide,
  signMethod,
  versionKind,
  factCategory,
  policy,
  policyAck,
  policyVersion,
  recordCategory,
  recordFact,
  recordFile,
  resolution,
  resolutionLink,
};
