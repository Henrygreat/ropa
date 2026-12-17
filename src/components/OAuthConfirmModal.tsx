import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { apiRequest, PendingOAuthSelectionResponse } from '../api/client';
import { PlatformBadge } from './PlatformGlyph';

interface OAuthConfirmModalProps {
  selectionToken: string;
  onClose: () => void;
  onConfirmed: (providerName: string, displayName: string, workspaceId: string) => Promise<void>;
  onError: (msg: string) => void;
}

export const OAuthConfirmModal: React.FC<OAuthConfirmModalProps> = ({
  selectionToken,
  onClose,
  onConfirmed,
  onError,
}) => {
  const [data, setData] = useState<PendingOAuthSelectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setLoadErr(null);
    apiRequest<PendingOAuthSelectionResponse>(
      `/api/oauth/pending/${encodeURIComponent(selectionToken)}`
    )
      .then((res) => {
        setData(res);
        // For single identity we display it for explicit confirmation;
        // for multiple destinations we leave nothing pre-selected so user MUST choose explicitly.
        if (res.mode === 'confirm_single' && res.candidates.length === 1) {
          setSelectedId(res.candidates[0].externalAccountId);
        } else {
          setSelectedId('');
        }
      })
      .catch((err) => {
        setLoadErr(err instanceof Error ? err.message : 'Unable to load pending OAuth selection.');
      })
      .finally(() => setLoading(false));
  }, [selectionToken]);

  const handleConfirm = async () => {
    if (!data || !selectedId) return;
    setSubmitting(true);
    try {
      const chosen = data.candidates.find((c) => c.externalAccountId === selectedId);
      await apiRequest(`/api/oauth/pending/${encodeURIComponent(selectionToken)}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ externalAccountId: selectedId }),
      });
      await onConfirmed(
        data.providerName,
        chosen?.displayName || selectedId,
        data.workspaceId
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to confirm destination.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    try {
      await apiRequest(`/api/oauth/pending/${encodeURIComponent(selectionToken)}/cancel`, {
        method: 'POST',
      });
    } catch {
      // ignore if already expired
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-[26px] bg-[#121217] border border-[#2B2B38] p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {data && <PlatformBadge platformId={data.provider} size="md" />}
            <div>
              <h3 className="text-base font-extrabold text-white">
                {data?.mode === 'select_multiple'
                  ? `Select ${data.providerName} Destination`
                  : data
                  ? `Confirm ${data.providerName} Identity`
                  : 'Verify Provider Destination'}
              </h3>
              {data && (
                <p className="text-xs text-zinc-400">
                  Target workspace: <strong className="text-white">{data.workspaceName}</strong> ·
                  Nothing is saved until you confirm
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="p-1.5 rounded-lg bg-[#1C1C25] text-zinc-400 hover:text-white"
            aria-label="Cancel connection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <p className="text-xs text-zinc-400 py-6 text-center">
            Loading verified destinations from server…
          </p>
        ) : loadErr ? (
          <div className="rounded-2xl bg-rose-500/15 border border-rose-500/35 p-4 text-xs text-rose-200">
            {loadErr}
          </div>
        ) : data ? (
          <>
            <div className="rounded-2xl bg-[#17171F] border border-[#262634] px-4 py-3 text-xs text-zinc-300 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
              <span>
                {data.mode === 'select_multiple'
                  ? `${data.providerName} returned ${data.candidates.length} eligible destinations. Choose the exact account that belongs to "${data.workspaceName}". Only the destination you select will be saved.`
                  : `${data.providerName} verified one identity. Confirm that this name and handle match "${data.workspaceName}" before saving.`}
              </span>
            </div>

            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
              {data.candidates.map((cand) => {
                const isSelected = selectedId === cand.externalAccountId;
                return (
                  <button
                    key={cand.externalAccountId}
                    type="button"
                    onClick={() => setSelectedId(cand.externalAccountId)}
                    className={`w-full text-left rounded-2xl p-4 border transition-all flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-[#1B1B26] border-[#EE4216] ring-1 ring-[#EE4216]/40'
                        : 'bg-[#16161D] border-[#262632] hover:border-zinc-500'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-extrabold text-white">
                          {cand.displayName}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#101014] border border-[#2A2A36] text-[10px] font-bold text-zinc-300">
                          {cand.accountType}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-[#F5C518]">{cand.handle}</p>
                      {cand.linkedContext && (
                        <p className="text-[11px] text-zinc-400">{cand.linkedContext}</p>
                      )}
                      {cand.grantedScopes && cand.grantedScopes.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {cand.grantedScopes.map((s) => (
                            <span
                              key={s}
                              className="px-1.5 py-0.5 rounded bg-[#101014] border border-[#262632] text-[10px] font-mono text-zinc-300"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                      {cand.blockerReason && (
                        <p className="text-[11px] text-[#FF8968] flex items-center gap-1 pt-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {cand.blockerReason}
                        </p>
                      )}
                    </div>

                    <span
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected
                          ? 'bg-[#EE4216] border-[#EE4216] text-white'
                          : 'border-zinc-600 text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#1F1F29]">
              <span className="text-[11px] text-zinc-500">
                Auto-publishing remains OFF until explicitly enabled by an ENCIF admin.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-4 py-2 rounded-xl bg-[#1D1D26] hover:bg-[#272734] text-xs font-bold text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedId || submitting}
                  onClick={handleConfirm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] disabled:opacity-40 text-[#09090B] text-xs font-extrabold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {submitting ? 'Saving…' : `Confirm & Save to ${data.workspaceName}`}
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
