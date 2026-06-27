import { AnimatePresence, motion } from 'framer-motion'
import { Check, ShieldCheck, X } from 'lucide-react'
import type { ApprovalDecision } from '../../backendApi'
import type { PendingApprovalItem } from './chatTypes'

const approvalChoices: ApprovalDecision[] = ['approve_once', 'approve_always', 'reject']

const approvalDecisionLabel = (decision: ApprovalDecision) => {
  if (decision === 'approve_always') return 'Approve and remember'
  if (decision === 'reject') return 'Reject'

  return 'Approve once'
}

const approvalDecisionDetail = (decision: ApprovalDecision) => {
  if (decision === 'approve_always') return 'Do not ask again for matching requests in this chat.'
  if (decision === 'reject') return 'Do not run this request.'

  return 'Allow this request one time.'
}

const ApprovalDecisionIcon = ({ decision }: { decision: ApprovalDecision }) => {
  if (decision === 'approve_always') return <ShieldCheck size={15} />
  if (decision === 'reject') return <X size={15} />

  return <Check size={15} />
}

function PendingApprovalCard({
  approval,
  active,
  onDecision,
  stackIndex,
  stackTotal,
}: {
  approval: PendingApprovalItem
  active: boolean
  onDecision: (approvalId: string, decision: ApprovalDecision) => void
  stackIndex: number
  stackTotal: number
}) {
  const locked = !active

  return (
    <motion.div
      className={`approval-card approval-card-${approval.status} ${active ? 'active' : 'stacked'}`}
      layout
      style={{ zIndex: 20 - stackIndex }}
      initial={{ opacity: 0, y: 16, scale: 0.985 }}
      animate={{ opacity: active ? 1 : 0.72, y: active ? 0 : -12 * stackIndex, scale: active ? 1 : 1 - stackIndex * 0.018 }}
      exit={{ opacity: 0, y: 10, scale: 0.985 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
    >
      <div className="approval-card-glow" />
      <div className="approval-card-header">
        <div className="approval-card-title">
          <strong>{approval.reason ?? 'Allow this request?'}</strong>
          <span>{approval.toolName}</span>
        </div>
        {stackTotal > 1 ? <span className="approval-stack-count">{`${stackIndex + 1}/${stackTotal}`}</span> : null}
      </div>

      <div className="approval-card-body">
        <div className="approval-card-meta">
          {approval.risk ? <span>{approval.risk}</span> : null}
          {approval.safety ? <span>{approval.safety}</span> : null}
          {approval.sandboxMode ? <span>{approval.sandboxMode}</span> : null}
          {approval.approvalPolicy ? <span>{approval.approvalPolicy}</span> : null}
        </div>
        {approval.inputPreview ? (
          <pre className="approval-card-input" aria-label="Input">
            {approval.inputPreview}
          </pre>
        ) : null}
        {approval.error ? <div className="approval-card-error">{approval.error}</div> : null}

        <div className="approval-choice-list" aria-label="Approval choices">
          {approvalChoices.map((decision, index) => (
            <button
              className={`approval-choice approval-choice-${decision}`}
              type="button"
              disabled={locked}
              onClick={() => onDecision(approval.id, decision)}
              key={decision}
            >
              <span className="approval-choice-index">{index + 1}</span>
              <span className="approval-choice-copy">
                <strong>{approvalDecisionLabel(decision)}</strong>
                <span>{approvalDecisionDetail(decision)}</span>
              </span>
              <span className="approval-choice-icon" aria-hidden="true">
                <ApprovalDecisionIcon decision={decision} />
              </span>
            </button>
          ))}
        </div>
      </div>
    </motion.div>
  )
}

export function PendingApprovalStack({
  approvals,
  onDecision,
}: {
  approvals: PendingApprovalItem[]
  onDecision: (approvalId: string, decision: ApprovalDecision) => void
}) {
  if (approvals.length === 0) {
    return null
  }

  const orderedApprovals = [...approvals].sort(
    (firstApproval, secondApproval) =>
      (firstApproval.createdAtMs ?? Number.MAX_SAFE_INTEGER) -
      (secondApproval.createdAtMs ?? Number.MAX_SAFE_INTEGER),
  )
  const visibleApprovals = orderedApprovals.slice(0, 4)

  return (
    <div className="approval-stack" aria-live="polite" aria-label="Approval required">
      <AnimatePresence initial={false}>
        {visibleApprovals.map((approval, index) => (
          <PendingApprovalCard
            approval={approval}
            active={index === 0}
            onDecision={onDecision}
            stackIndex={index}
            stackTotal={orderedApprovals.length}
            key={approval.id}
          />
        ))}
      </AnimatePresence>
    </div>
  )
}
