import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Play,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { ApiAsset, apiRequest } from '../api/client';

export interface TranscriptSegmentUI {
  id: string;
  assetId: string;
  speaker: string;
  startSec: number;
  endSec: number;
  text: string;
  confidence: number;
  verified: boolean;
  suggestedExcerpt: boolean;
  excerptReason?: string;
  source: string;
}

export interface VideoTimelineClipUI {
  id: string;
  assetId: string;
  kind: 'video' | 'image';
  label: string;
  role: 'opening_hook' | 'spoken_message' | 'b_roll' | 'closing_visual';
  sourceDurationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  cropX: number;
  cropY: number;
  zoom: number;
  muteOriginalAudio: boolean;
  preserveOriginalIdentity: true;
}

export interface VideoCaptionItemUI {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  yPositionPct: number;
}

export interface VideoEdlUI {
  version: number;
  aspectRatio: '9:16';
  width: number;
  height: number;
  fps: number;
  targetDurationSec: number;
  primaryColor: string;
  secondaryColor: string;
  clips: VideoTimelineClipUI[];
  captions: VideoCaptionItemUI[];
  openingTitle: {
    enabled: boolean;
    startSec: number;
    durationSec: number;
    eyebrow: string;
    headline: string;
    subheadline: string;
    yPositionPct: number;
  };
  logoOverlay: {
    enabled: boolean;
    assetId: string | null;
    position: 'top_left' | 'top_right';
    scale: number;
  };
  closingCard: {
    enabled: boolean;
    durationSec: number;
    mode: 'branded_card' | 'custom_graphic';
    customCardAssetId: string | null;
    eyebrow: string;
    headline: string;
    eventDetails: string;
    ctaLabel: string;
    backgroundColor: string;
    accentColor: string;
  };
  audio: {
    speechGainDb: number;
    musicAssetId: string | null;
    musicGainDb: number;
    duckMusicUnderSpeech: boolean;
    preserveOriginalSpeech: true;
  };
  safeArea: {
    showGuides: boolean;
    topSafePct: number;
    bottomSafePct: number;
    sideSafePct: number;
  };
}

export interface VideoRenderJobUI {
  id: string;
  expectedEdlVersion: number;
  status: 'QUEUED' | 'CLAIMED' | 'RENDERING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  progressPct: number;
  stageLabel: string;
  outputAssetId: string | null;
  outputDurationSec: number | null;
  outputWidth: number | null;
  outputHeight: number | null;
  outputSizeBytes: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface VideoProjectUI {
  id: string;
  workspaceId: string;
  planEntryId: string | null;
  linkedVariantId: string | null;
  accountId: string;
  platformId: string;
  formatId: string;
  title: string;
  briefSummary: string;
  targetDurationSec: number;
  status: string;
  transcript: TranscriptSegmentUI[];
  reviewChecks: {
    transcriptReviewed: boolean;
    namesVerified: boolean;
    quotesInContext: boolean;
    eventDetailsConfirmed: boolean;
    notes: string;
  };
  editDecisionList: VideoEdlUI;
  edlVersion: number;
  latestRenderAssetId: string | null;
  latestRenderJobId: string | null;
  renderJobs: VideoRenderJobUI[];
}

interface VideoStudioModalProps {
  workspaceId: string;
  workspaceName: string;
  planEntryId: string;
  destinationLabel: string;
  assets: ApiAsset[];
  onClose: () => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string) => void;
  onNavigateCalendar: () => void;
}

type StudioEditorTab = 'transcript' | 'timeline' | 'captions' | 'graphics' | 'audio';

export const VideoStudioModal: React.FC<VideoStudioModalProps> = ({
  workspaceId,
  workspaceName,
  planEntryId,
  destinationLabel,
  assets,
  onClose,
  onRefreshAll,
  onNotify,
  onNavigateCalendar,
}) => {
  const [project, setProject] = useState<VideoProjectUI | null>(null);
  const [edl, setEdl] = useState<VideoEdlUI | null>(null);
  const [transcript, setTranscript] = useState<TranscriptSegmentUI[]>([]);
  const [reviewChecks, setReviewChecks] = useState({
    transcriptReviewed: false,
    namesVerified: false,
    quotesInContext: false,
    eventDetailsConfirmed: false,
    notes: '',
  });
  const [activeTab, setActiveTab] = useState<StudioEditorTab>('timeline');
  const [previewMode, setPreviewMode] = useState<'timeline' | 'mp4'>('timeline');
  const [playheadSec, setPlayheadSec] = useState(0);
  const [speakerInput, setSpeakerInput] = useState(`${workspaceName} Speaker`);
  const [spokenNotes, setSpokenNotes] = useState('');
  const [targetDur, setTargetDur] = useState(30);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  const videoAssets = useMemo(() => assets.filter((a) => a.mediaType === 'VIDEO'), [assets]);
  const imageAssets = useMemo(() => assets.filter((a) => a.mediaType === 'IMAGE'), [assets]);
  const audioAssets = useMemo(() => assets.filter((a) => a.mediaType === 'AUDIO'), [assets]);
  const visualAssets = useMemo(
    () => assets.filter((a) => a.mediaType === 'VIDEO' || a.mediaType === 'IMAGE'),
    [assets]
  );

  const hydrateProject = useCallback((p: VideoProjectUI) => {
    setProject(p);
    setEdl(p.editDecisionList);
    setTranscript(Array.isArray(p.transcript) ? p.transcript : []);
    setReviewChecks({
      transcriptReviewed: Boolean(p.reviewChecks?.transcriptReviewed),
      namesVerified: Boolean(p.reviewChecks?.namesVerified),
      quotesInContext: Boolean(p.reviewChecks?.quotesInContext),
      eventDetailsConfirmed: Boolean(p.reviewChecks?.eventDetailsConfirmed),
      notes: p.reviewChecks?.notes || '',
    });
    setTargetDur(p.targetDurationSec || 30);
  }, []);

  const openOrLoadProject = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ project: VideoProjectUI }>(
        `/api/workspaces/${workspaceId}/video-studio/projects`,
        {
          method: 'POST',
          body: JSON.stringify({ planEntryId, targetDurationSec: 30 }),
        }
      );
      hydrateProject(res.project);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to open Video Studio project.');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [workspaceId, planEntryId, hydrateProject, onNotify, onClose]);

  useEffect(() => {
    openOrLoadProject();
  }, [openOrLoadProject]);

  // Poll render progress while a background VideoRenderJob is active
  const latestJob = project?.renderJobs?.[0] || null;
  const isRenderActive =
    latestJob?.status === 'QUEUED' ||
    latestJob?.status === 'CLAIMED' ||
    latestJob?.status === 'RENDERING';

  useEffect(() => {
    if (!project || !isRenderActive) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiRequest<{ project: VideoProjectUI }>(
          `/api/workspaces/${workspaceId}/video-studio/projects/${project.id}`
        );
        setProject(res.project);
        const job = res.project.renderJobs?.[0];
        if (job?.status === 'SUCCEEDED') {
          onNotify('9:16 MP4 render completed! Preview it or attach it to the planned post.');
          setPreviewMode('mp4');
          await onRefreshAll();
        } else if (job?.status === 'FAILED') {
          onNotify(`Render failed: ${job.errorMessage || 'Check source clips and retry.'}`);
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [project, isRenderActive, workspaceId, onNotify, onRefreshAll]);

  const totalDurationSec = useMemo(() => {
    if (!edl) return 0;
    const clipsDur = edl.clips.reduce(
      (sum, c) => sum + Math.max(0.5, Number(c.trimEndSec) - Number(c.trimStartSec)),
      0
    );
    const closingDur = edl.closingCard.enabled ? Number(edl.closingCard.durationSec || 4) : 0;
    return Number((clipsDur + closingDur).toFixed(1));
  }, [edl]);

  // Compute active visual layer at current playheadSec for live 9:16 preview
  const previewState = useMemo(() => {
    if (!edl) return null;
    let cursor = 0;
    let activeClip: VideoTimelineClipUI | null = null;
    for (const c of edl.clips) {
      const dur = Math.max(0.5, c.trimEndSec - c.trimStartSec);
      if (playheadSec >= cursor && playheadSec < cursor + dur) {
        activeClip = c;
        break;
      }
      cursor += dur;
    }
    const inClosing = edl.closingCard.enabled && playheadSec >= cursor;
    const showOpeningTitle =
      edl.openingTitle.enabled &&
      playheadSec >= edl.openingTitle.startSec &&
      playheadSec <= edl.openingTitle.startSec + edl.openingTitle.durationSec;
    const activeCaption =
      edl.captions.find((cap) => playheadSec >= cap.startSec && playheadSec <= cap.endSec) || null;
    return { activeClip, inClosing, showOpeningTitle, activeCaption };
  }, [edl, playheadSec]);

  const handleUploadMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      await apiRequest(`/api/workspaces/${workspaceId}/assets`, {
        method: 'POST',
        body: fd,
      });
      onNotify(`Uploaded "${file.name}" to ${workspaceName} Content Bank (original preserved).`);
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveProject = async (): Promise<VideoProjectUI | null> => {
    if (!project || !edl) return null;
    setBusy(true);
    try {
      const res = await apiRequest<{ project: VideoProjectUI }>(
        `/api/workspaces/${workspaceId}/video-studio/projects/${project.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            targetDurationSec: targetDur,
            transcript,
            reviewChecks,
            editDecisionList: { ...edl, targetDurationSec: targetDur },
          }),
        }
      );
      hydrateProject(res.project);
      onNotify(`Saved non-destructive edit decisions (EDL v${res.project.edlVersion}).`);
      return res.project;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save edits.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleTranscribe = async (assetId?: string) => {
    if (!project) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ project: VideoProjectUI; providerLabel: string }>(
        `/api/workspaces/${workspaceId}/video-studio/projects/${project.id}/transcribe`,
        {
          method: 'POST',
          body: JSON.stringify({
            assetId: assetId || videoAssets[0]?.id,
            speakerName: speakerInput,
            spokenNotes,
          }),
        }
      );
      hydrateProject(res.project);
      onNotify(`Transcript generated via ${res.providerLabel}. Review names & quotes before rendering.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssembleRoughCut = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ project: VideoProjectUI; totalDurationSec: number }>(
        `/api/workspaces/${workspaceId}/video-studio/projects/${project.id}/rough-cut`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetDurationSec: targetDur,
            musicAssetId: edl?.audio.musicAssetId || audioAssets[0]?.id || null,
          }),
        }
      );
      hydrateProject(res.project);
      setActiveTab('timeline');
      onNotify(`Assembled ${res.totalDurationSec}s vertical 9:16 rough cut. Review and refine clips below.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rough cut assembly failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenderMp4 = async () => {
    const saved = await handleSaveProject();
    if (!saved) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ job: VideoRenderJobUI }>(
        `/api/workspaces/${workspaceId}/video-studio/projects/${saved.id}/render`,
        { method: 'POST' }
      );
      setProject((prev) =>
        prev
          ? {
              ...prev,
              status: 'RENDERING',
              latestRenderJobId: res.job.id,
              renderJobs: [res.job, ...(prev.renderJobs || [])],
            }
          : prev
      );
      onNotify('Queued 9:16 MP4 render on the background video worker (does not delay scheduled publishing).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to queue MP4 render.');
    } finally {
      setBusy(false);
    }
  };

  const handleAttachToPost = async () => {
    if (!project) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        approvalRevoked: boolean;
        cancelledJobsCount: number;
      }>(`/api/workspaces/${workspaceId}/video-studio/projects/${project.id}/attach`, {
        method: 'POST',
      });
      await onRefreshAll();
      onNotify(
        res.approvalRevoked
          ? `Attached rendered MP4 to Calendar & Queue. Previous approval was revoked (${res.cancelledJobsCount} job cancelled) — fresh ENCIF approval required.`
          : 'Attached rendered 9:16 MP4 to the planned post in Calendar & Queue!'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not attach render.');
    } finally {
      setBusy(false);
    }
  };

  const moveClip = (idx: number, dir: -1 | 1) => {
    if (!edl) return;
    const target = idx + dir;
    if (target < 0 || target >= edl.clips.length) return;
    const next = [...edl.clips];
    [next[idx], next[target]] = [next[target], next[idx]];
    setEdl({ ...edl, clips: next });
  };

  const splitClip = (idx: number) => {
    if (!edl) return;
    const c = edl.clips[idx];
    const dur = c.trimEndSec - c.trimStartSec;
    if (dur < 1.2) return;
    const mid = Number((c.trimStartSec + dur / 2).toFixed(2));
    const left: VideoTimelineClipUI = { ...c, trimEndSec: mid };
    const right: VideoTimelineClipUI = {
      ...c,
      id: `${c.id}_b_${Date.now().toString(36)}`,
      label: `${c.label} (Part 2)`,
      trimStartSec: mid,
    };
    const next = [...edl.clips];
    next.splice(idx, 1, left, right);
    setEdl({ ...edl, clips: next });
  };

  const renderAssetObj = assets.find((a) => a.id === project?.latestRenderAssetId) || null;

  if (loading || !project || !edl) {
    return (
      <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4">
        <div className="rounded-2xl bg-[#121217] border border-[#2A2A36] px-6 py-5 text-xs text-zinc-300">
          Opening Video Studio project…
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-6xl rounded-[28px] bg-[#101015] border border-[#2A2A38] shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#1F1F2B] flex flex-wrap items-center justify-between gap-3 bg-[#14141B]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EE4216]/20 border border-[#EE4216]/40 flex items-center justify-center">
              <Film className="w-5 h-5 text-[#FF7652]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-extrabold text-white truncate">
                  Video Studio · {project.title}
                </h3>
                <span className="px-2 py-0.5 rounded bg-[#1E1E29] text-[10px] font-mono text-zinc-300">
                  9:16 Vertical MP4 · EDL v{project.edlVersion}
                </span>
                <span className="px-2 py-0.5 rounded bg-sky-500/15 text-[10px] font-bold text-sky-300">
                  {totalDurationSec}s / {targetDur}s target
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 truncate">
                Linked Destination: {destinationLabel} · Non-destructive edits (originals preserved)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1E1E2A] hover:bg-[#282838] border border-[#2F2F40] text-xs font-bold text-white">
              <Upload className="w-3.5 h-3.5 text-[#F5C518]" />
              {uploading ? 'Uploading…' : 'Upload Footage / Audio / Graphic'}
              <input
                type="file"
                accept="video/*,audio/*,image/*"
                onChange={handleUploadMedia}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-[#1C1C26] text-zinc-400 hover:text-white"
              aria-label="Close Video Studio"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Studio Split */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 p-5">
          {/* Left: 9:16 Vertical Safe-Area Preview & Render Monitor */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-[#171720] border border-[#272736] p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('timeline')}
                  className={`px-2.5 py-1 rounded-lg ${
                    previewMode === 'timeline' ? 'bg-[#EE4216] text-white' : 'text-zinc-400'
                  }`}
                >
                  Timeline Preview
                </button>
                <button
                  type="button"
                  disabled={!renderAssetObj}
                  onClick={() => setPreviewMode('mp4')}
                  className={`px-2.5 py-1 rounded-lg disabled:opacity-40 ${
                    previewMode === 'mp4' ? 'bg-[#4ADE80] text-[#09090B]' : 'text-zinc-400'
                  }`}
                >
                  Rendered MP4 {renderAssetObj ? '✓' : ''}
                </button>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edl.safeArea.showGuides}
                  onChange={(e) =>
                    setEdl({
                      ...edl,
                      safeArea: { ...edl.safeArea, showGuides: e.target.checked },
                    })
                  }
                />
                Safe-area guides
              </label>
            </div>

            {/* 9:16 Stage */}
            <div className="mx-auto w-[270px] sm:w-[300px] aspect-[9/16] rounded-[26px] bg-[#0B0B10] border border-[#2C2C3C] relative overflow-hidden shadow-2xl">
              {previewMode === 'mp4' && renderAssetObj ? (
                <video
                  key={renderAssetObj.id}
                  src={renderAssetObj.downloadUrl}
                  controls
                  playsInline
                  className="w-full h-full object-cover bg-black"
                />
              ) : (
                <>
                  {/* Base visual layer */}
                  {previewState?.inClosing ? (
                    edl.closingCard.mode === 'custom_graphic' && edl.closingCard.customCardAssetId ? (
                      <img
                        src={
                          assets.find((a) => a.id === edl.closingCard.customCardAssetId)?.downloadUrl
                        }
                        alt="Closing Card"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className="w-full h-full flex flex-col items-center justify-center text-center p-6 space-y-3"
                        style={{ backgroundColor: edl.closingCard.backgroundColor }}
                      >
                        <span
                          className="text-[10px] font-bold tracking-widest uppercase"
                          style={{ color: edl.secondaryColor }}
                        >
                          {edl.closingCard.eyebrow}
                        </span>
                        <p className="text-lg font-black text-white leading-tight">
                          {edl.closingCard.headline}
                        </p>
                        <p className="text-[11px] text-zinc-300">{edl.closingCard.eventDetails}</p>
                        <span
                          className="px-4 py-1.5 rounded-full text-xs font-extrabold text-white"
                          style={{ backgroundColor: edl.closingCard.accentColor }}
                        >
                          {edl.closingCard.ctaLabel}
                        </span>
                      </div>
                    )
                  ) : previewState?.activeClip ? (
                    (() => {
                      const asset = assets.find((a) => a.id === previewState.activeClip!.assetId);
                      if (asset?.mediaType === 'IMAGE') {
                        return (
                          <img
                            src={asset.downloadUrl}
                            alt={asset.title}
                            className="w-full h-full object-cover"
                            style={{
                              objectPosition: `${previewState.activeClip.cropX}% ${previewState.activeClip.cropY}%`,
                              transform: `scale(${previewState.activeClip.zoom})`,
                            }}
                          />
                        );
                      }
                      if (asset?.mediaType === 'VIDEO') {
                        return (
                          <video
                            key={asset.id}
                            src={asset.downloadUrl}
                            muted
                            playsInline
                            className="w-full h-full object-cover"
                            style={{
                              objectPosition: `${previewState.activeClip.cropX}% ${previewState.activeClip.cropY}%`,
                              transform: `scale(${previewState.activeClip.zoom})`,
                            }}
                          />
                        );
                      }
                      return (
                        <div className="w-full h-full flex flex-col items-center justify-center text-zinc-500 text-xs p-4 text-center">
                          <Film className="w-8 h-8 mb-2" />
                          {previewState.activeClip.label}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-zinc-500 text-xs p-6 text-center">
                      <Film className="w-8 h-8 mb-2" />
                      Upload footage or photos, then click “Assemble Rough Cut”.
                    </div>
                  )}

                  {/* Workspace Logo Overlay */}
                  {edl.logoOverlay.enabled && edl.logoOverlay.assetId && (
                    <img
                      src={assets.find((a) => a.id === edl.logoOverlay.assetId)?.downloadUrl}
                      alt="Workspace Logo"
                      className={`absolute top-[7%] w-10 h-10 object-contain rounded-lg bg-black/35 p-1 ${
                        edl.logoOverlay.position === 'top_left' ? 'left-[8%]' : 'right-[8%]'
                      }`}
                    />
                  )}

                  {/* Branded Opening Title Overlay */}
                  {previewState?.showOpeningTitle && !previewState.inClosing && (
                    <div
                      className="absolute inset-x-[8%] rounded-2xl bg-black/80 border p-3 space-y-1"
                      style={{
                        top: `${edl.openingTitle.yPositionPct}%`,
                        borderColor: edl.primaryColor,
                      }}
                    >
                      <p
                        className="text-[9px] font-bold tracking-widest uppercase"
                        style={{ color: edl.secondaryColor }}
                      >
                        {edl.openingTitle.eyebrow}
                      </p>
                      <p className="text-sm font-black text-white leading-tight">
                        {edl.openingTitle.headline}
                      </p>
                      {edl.openingTitle.subheadline && (
                        <p className="text-[10px] text-zinc-200">{edl.openingTitle.subheadline}</p>
                      )}
                    </div>
                  )}

                  {/* Readable Caption Pill inside 9:16 Safe Area */}
                  {previewState?.activeCaption && !previewState.inClosing && (
                    <div
                      className="absolute inset-x-[8%] rounded-xl bg-black/85 border px-3 py-2 text-center"
                      style={{
                        top: `${previewState.activeCaption.yPositionPct}%`,
                        transform: 'translateY(-50%)',
                        borderColor: edl.secondaryColor,
                      }}
                    >
                      <p className="text-xs font-extrabold text-white leading-snug">
                        {previewState.activeCaption.text}
                      </p>
                    </div>
                  )}

                  {/* 9:16 Caption & Title Safe Area Guides */}
                  {edl.safeArea.showGuides && (
                    <div className="pointer-events-none absolute inset-0">
                      <div
                        className="absolute inset-x-0 top-0 bg-rose-500/12 border-b border-dashed border-rose-400/60 flex items-end justify-center pb-1"
                        style={{ height: `${edl.safeArea.topSafePct}%` }}
                      >
                        <span className="text-[8px] font-bold uppercase text-rose-300">
                          Top UI / Status Zone
                        </span>
                      </div>
                      <div
                        className="absolute inset-x-0 bottom-0 bg-rose-500/12 border-t border-dashed border-rose-400/60 flex items-start justify-center pt-1"
                        style={{ height: `${edl.safeArea.bottomSafePct}%` }}
                      >
                        <span className="text-[8px] font-bold uppercase text-rose-300">
                          Bottom Reels / TikTok Safe Limit
                        </span>
                      </div>
                      <div
                        className="absolute inset-y-0 right-0 border-l border-dashed border-amber-400/50"
                        style={{ width: `${edl.safeArea.sideSafePct}%` }}
                      />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Playhead Scrubber */}
            {previewMode === 'timeline' && (
              <div className="rounded-xl bg-[#16161E] border border-[#252534] px-3 py-2 space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-300">
                  <span>Playhead: {playheadSec.toFixed(1)}s</span>
                  <span>Total: {totalDurationSec}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalDurationSec)}
                  step={0.5}
                  value={playheadSec}
                  onChange={(e) => setPlayheadSec(Number(e.target.value))}
                  className="w-full accent-[#EE4216]"
                />
              </div>
            )}

            {/* Background Video Render Job Status */}
            {latestJob && (
              <div
                className={`rounded-2xl border p-3.5 space-y-2 text-xs ${
                  latestJob.status === 'FAILED'
                    ? 'bg-rose-500/10 border-rose-500/40'
                    : latestJob.status === 'SUCCEEDED'
                    ? 'bg-[#4ADE80]/10 border-[#4ADE80]/35'
                    : 'bg-sky-500/10 border-sky-500/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-white">
                    Background Render ({latestJob.status})
                  </span>
                  <span className="font-mono text-[11px] text-zinc-200">
                    {latestJob.progressPct}%
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      latestJob.status === 'FAILED'
                        ? 'bg-rose-500'
                        : latestJob.status === 'SUCCEEDED'
                        ? 'bg-[#4ADE80]'
                        : 'bg-sky-400'
                    }`}
                    style={{ width: `${latestJob.progressPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-zinc-200">{latestJob.stageLabel}</p>
                {latestJob.errorMessage && (
                  <p className="text-[11px] text-rose-300">{latestJob.errorMessage}</p>
                )}
                {latestJob.status === 'SUCCEEDED' && latestJob.outputDurationSec && (
                  <p className="text-[11px] text-[#86EFAC] font-mono">
                    MP4 Ready · {latestJob.outputWidth}×{latestJob.outputHeight} ·{' '}
                    {latestJob.outputDurationSec}s ·{' '}
                    {Math.round((latestJob.outputSizeBytes || 0) / 1024)} KB
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Right: 5 Interactive Editing Panels */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap gap-1.5 border-b border-[#1E1E2A] pb-2.5">
              {(
                [
                  { id: 'transcript', label: '1. Transcript & Rough Cut', icon: FileText },
                  { id: 'timeline', label: `2. Timeline (${edl.clips.length})`, icon: Scissors },
                  { id: 'captions', label: `3. Captions (${edl.captions.length})`, icon: Type },
                  { id: 'graphics', label: '4. Titles & Closing Card', icon: Layers },
                  { id: 'audio', label: '5. Audio Balance', icon: Volume2 },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold ${
                      activeTab === t.id
                        ? 'bg-white text-[#09090B]'
                        : 'bg-[#171720] text-zinc-300 hover:bg-[#222230]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {t.label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: Transcript, Excerpts, Rough Cut & Editor Review */}
            {activeTab === 'transcript' && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                        Target Duration
                      </label>
                      <select
                        value={targetDur}
                        onChange={(e) => setTargetDur(Number(e.target.value))}
                        className="w-full rounded-xl bg-[#101016] border border-[#2A2A38] px-3 py-2 text-xs text-white"
                      >
                        <option value={15}>15 seconds (Quick Teaser)</option>
                        <option value={30}>30 seconds (Short-Form Standard)</option>
                        <option value={45}>45 seconds (Extended Invite)</option>
                        <option value={60}>60 seconds (Full Story)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                        Speaker Name (verified on screen)
                      </label>
                      <input
                        value={speakerInput}
                        onChange={(e) => setSpeakerInput(e.target.value)}
                        className="w-full rounded-xl bg-[#101016] border border-[#2A2A38] px-3 py-2 text-xs text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      Optional Spoken Script / Key Speaker Quotes (1 line per beat)
                    </label>
                    <textarea
                      rows={3}
                      value={spokenNotes}
                      onChange={(e) => setSpokenNotes(e.target.value)}
                      placeholder="Paste key spoken lines or leave blank to transcribe from uploaded footage…"
                      className="w-full rounded-xl bg-[#101016] border border-[#2A2A38] px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || videoAssets.length === 0}
                      onClick={() => handleTranscribe(videoAssets[0]?.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E1E2B] hover:bg-[#29293A] border border-[#323246] text-xs font-bold text-white disabled:opacity-45"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#F5C518]" /> Transcribe Footage
                    </button>
                    <button
                      type="button"
                      disabled={busy || visualAssets.length === 0}
                      onClick={handleAssembleRoughCut}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] text-xs font-extrabold text-white disabled:opacity-45"
                    >
                      <Play className="w-3.5 h-3.5" /> Assemble {targetDur}s Rough Cut
                    </button>
                  </div>
                </div>

                {transcript.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-white">
                      Timestamped Transcript ({transcript.length} segments — speaker words kept in context)
                    </p>
                    {transcript.map((seg, i) => (
                      <div
                        key={seg.id}
                        className={`rounded-xl border p-3 space-y-1.5 ${
                          seg.suggestedExcerpt
                            ? 'bg-[#4ADE80]/8 border-[#4ADE80]/30'
                            : 'bg-[#15151D] border-[#252532]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-mono text-zinc-400">
                            {seg.startSec}s → {seg.endSec}s · {seg.speaker}
                          </span>
                          {seg.suggestedExcerpt && (
                            <span className="px-2 py-0.5 rounded-full bg-[#4ADE80]/15 text-[#4ADE80] font-bold">
                              Suggested Excerpt · {seg.excerptReason}
                            </span>
                          )}
                        </div>
                        <input
                          value={seg.text}
                          onChange={(e) => {
                            const next = [...transcript];
                            next[i] = { ...seg, text: e.target.value, verified: true };
                            setTranscript(next);
                          }}
                          className="w-full rounded-lg bg-[#101016] border border-[#282836] px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Editor Review Checklist */}
                <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 space-y-2">
                  <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#4ADE80]" /> Editor Accuracy Review
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-200">
                    {(
                      [
                        ['transcriptReviewed', 'Transcript & timestamps reviewed'],
                        ['namesVerified', 'Speaker names & titles verified'],
                        ['quotesInContext', 'Speaker words kept accurately in context'],
                        ['eventDetailsConfirmed', 'On-screen event date, time & venue confirmed'],
                      ] as const
                    ).map(([k, label]) => (
                      <label key={k} className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reviewChecks[k]}
                          onChange={(e) =>
                            setReviewChecks((prev) => ({ ...prev, [k]: e.target.checked }))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: Editable Multi-Clip Timeline */}
            {activeTab === 'timeline' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-zinc-400">
                    Trim, split, rearrange, replace footage, and adjust 9:16 focal crop without altering original files.
                  </p>
                  <button
                    type="button"
                    disabled={visualAssets.length === 0}
                    onClick={() => {
                      const first = visualAssets[0];
                      if (!first) return;
                      setEdl({
                        ...edl,
                        clips: [
                          ...edl.clips,
                          {
                            id: `clip_${Date.now().toString(36)}`,
                            assetId: first.id,
                            kind: first.mediaType === 'VIDEO' ? 'video' : 'image',
                            label: first.title,
                            role: 'b_roll',
                            sourceDurationSec: first.durationSec || 6,
                            trimStartSec: 0,
                            trimEndSec: Math.min(5, first.durationSec || 5),
                            cropX: 50,
                            cropY: 45,
                            zoom: 1,
                            muteOriginalAudio: first.mediaType === 'IMAGE',
                            preserveOriginalIdentity: true,
                          },
                        ],
                      });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1E1E2B] hover:bg-[#29293B] text-xs font-bold text-white disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#4ADE80]" /> Add Clip
                  </button>
                </div>

                {edl.clips.map((clip, idx) => (
                  <div
                    key={clip.id}
                    className="rounded-2xl bg-[#15151E] border border-[#262634] p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#EE4216]/20 text-[#FF8968] text-[10px] font-extrabold">
                          #{idx + 1} · {clip.role.replace(/_/g, ' ')}
                        </span>
                        <span className="text-xs font-bold text-white">{clip.label}</span>
                        <span className="text-[10px] font-mono text-zinc-400">
                          {(clip.trimEndSec - clip.trimStartSec).toFixed(1)}s
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveClip(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded-lg bg-[#1F1F2C] text-zinc-300 disabled:opacity-30"
                          title="Move earlier"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveClip(idx, 1)}
                          disabled={idx === edl.clips.length - 1}
                          className="p-1 rounded-lg bg-[#1F1F2C] text-zinc-300 disabled:opacity-30"
                          title="Move later"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => splitClip(idx)}
                          className="px-2 py-1 rounded-lg bg-[#1F1F2C] hover:bg-[#2B2B3C] text-[11px] font-bold text-zinc-200 inline-flex items-center gap-1"
                        >
                          <Scissors className="w-3 h-3" /> Split
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEdl({ ...edl, clips: edl.clips.filter((_, i) => i !== idx) })
                          }
                          className="p-1 rounded-lg bg-[#1F1F2C] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                          title="Remove clip"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                      <div className="col-span-2">
                        <label className="block text-[10px] text-zinc-400 mb-0.5">
                          Replace Footage / Visual
                        </label>
                        <select
                          value={clip.assetId}
                          onChange={(e) => {
                            const chosen = visualAssets.find((a) => a.id === e.target.value);
                            if (!chosen) return;
                            const next = [...edl.clips];
                            next[idx] = {
                              ...clip,
                              assetId: chosen.id,
                              kind: chosen.mediaType === 'VIDEO' ? 'video' : 'image',
                              label: chosen.title,
                              muteOriginalAudio: chosen.mediaType === 'IMAGE',
                            };
                            setEdl({ ...edl, clips: next });
                          }}
                          className="w-full rounded-lg bg-[#101016] border border-[#292938] px-2 py-1.5 text-white"
                        >
                          {visualAssets.map((a) => (
                            <option key={a.id} value={a.id}>
                              [{a.mediaType}] {a.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-0.5">Trim In (s)</label>
                        <input
                          type="number"
                          step={0.5}
                          min={0}
                          value={clip.trimStartSec}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value));
                            const next = [...edl.clips];
                            next[idx] = {
                              ...clip,
                              trimStartSec: v,
                              trimEndSec: Math.max(v + 0.5, clip.trimEndSec),
                            };
                            setEdl({ ...edl, clips: next });
                          }}
                          className="w-full rounded-lg bg-[#101016] border border-[#292938] px-2 py-1.5 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-0.5">Trim Out (s)</label>
                        <input
                          type="number"
                          step={0.5}
                          min={clip.trimStartSec + 0.5}
                          value={clip.trimEndSec}
                          onChange={(e) => {
                            const next = [...edl.clips];
                            next[idx] = {
                              ...clip,
                              trimEndSec: Math.max(clip.trimStartSec + 0.5, Number(e.target.value)),
                            };
                            setEdl({ ...edl, clips: next });
                          }}
                          className="w-full rounded-lg bg-[#101016] border border-[#292938] px-2 py-1.5 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-0.5">
                          Crop X / Zoom
                        </label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={clip.cropX}
                            onChange={(e) => {
                              const next = [...edl.clips];
                              next[idx] = { ...clip, cropX: Number(e.target.value) };
                              setEdl({ ...edl, clips: next });
                            }}
                            className="w-1/2 rounded-lg bg-[#101016] border border-[#292938] px-1.5 py-1.5 text-white"
                            title="Focal Crop X %"
                          />
                          <input
                            type="number"
                            step={0.05}
                            min={1}
                            max={1.6}
                            value={clip.zoom}
                            onChange={(e) => {
                              const next = [...edl.clips];
                              next[idx] = { ...clip, zoom: Number(e.target.value) };
                              setEdl({ ...edl, clips: next });
                            }}
                            className="w-1/2 rounded-lg bg-[#101016] border border-[#292938] px-1.5 py-1.5 text-white"
                            title="Zoom"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 3: Editable Captions */}
            {activeTab === 'captions' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-zinc-400">
                    Correct caption text, timing, and vertical position inside the 9:16 safe area.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setEdl({
                        ...edl,
                        captions: [
                          ...edl.captions,
                          {
                            id: `cap_${Date.now().toString(36)}`,
                            startSec: 0,
                            endSec: 4,
                            text: 'New on-screen caption',
                            yPositionPct: 72,
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1E1E2B] text-xs font-bold text-white"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#4ADE80]" /> Add Caption
                  </button>
                </div>

                {edl.captions.map((cap, idx) => (
                  <div
                    key={cap.id}
                    className="rounded-xl bg-[#15151E] border border-[#262634] p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2 text-[11px]">
                      <input
                        type="number"
                        step={0.5}
                        min={0}
                        value={cap.startSec}
                        onChange={(e) => {
                          const next = [...edl.captions];
                          next[idx] = { ...cap, startSec: Number(e.target.value) };
                          setEdl({ ...edl, captions: next });
                        }}
                        className="w-20 rounded-lg bg-[#101016] border border-[#292938] px-2 py-1 text-white"
                      />
                      <span className="text-zinc-500">to</span>
                      <input
                        type="number"
                        step={0.5}
                        min={0.5}
                        value={cap.endSec}
                        onChange={(e) => {
                          const next = [...edl.captions];
                          next[idx] = { ...cap, endSec: Number(e.target.value) };
                          setEdl({ ...edl, captions: next });
                        }}
                        className="w-20 rounded-lg bg-[#101016] border border-[#292938] px-2 py-1 text-white"
                      />
                      <span className="text-zinc-500 ml-auto">Y%:</span>
                      <input
                        type="number"
                        min={58}
                        max={80}
                        value={cap.yPositionPct}
                        onChange={(e) => {
                          const next = [...edl.captions];
                          next[idx] = { ...cap, yPositionPct: Number(e.target.value) };
                          setEdl({ ...edl, captions: next });
                        }}
                        className="w-16 rounded-lg bg-[#101016] border border-[#292938] px-2 py-1 text-white"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEdl({ ...edl, captions: edl.captions.filter((_, i) => i !== idx) })
                        }
                        className="p-1 text-zinc-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      value={cap.text}
                      onChange={(e) => {
                        const next = [...edl.captions];
                        next[idx] = { ...cap, text: e.target.value };
                        setEdl({ ...edl, captions: next });
                      }}
                      className="w-full rounded-lg bg-[#101016] border border-[#292938] px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* TAB 4: Opening Title, Logo Watermark & Closing CTA Card */}
            {activeTab === 'graphics' && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">Opening Branded Title</span>
                    <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={edl.openingTitle.enabled}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            openingTitle: { ...edl.openingTitle, enabled: e.target.checked },
                          })
                        }
                      />
                      Enabled
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      value={edl.openingTitle.headline}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          openingTitle: { ...edl.openingTitle, headline: e.target.value },
                        })
                      }
                      placeholder="Opening headline"
                      className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                    />
                    <input
                      value={edl.openingTitle.subheadline}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          openingTitle: { ...edl.openingTitle, subheadline: e.target.value },
                        })
                      }
                      placeholder="Event date / time subheadline"
                      className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>

                <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">
                      Closing Call-to-Action Card (Editable or Replace with Graphic)
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={edl.closingCard.enabled}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            closingCard: { ...edl.closingCard, enabled: e.target.checked },
                          })
                        }
                      />
                      Enabled
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={edl.closingCard.mode}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          closingCard: {
                            ...edl.closingCard,
                            mode: e.target.value as 'branded_card' | 'custom_graphic',
                          },
                        })
                      }
                      className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                    >
                      <option value="branded_card">Branded Text CTA Card</option>
                      <option value="custom_graphic">Custom Graphic / Flyer</option>
                    </select>
                    <input
                      type="number"
                      min={2}
                      max={8}
                      step={0.5}
                      value={edl.closingCard.durationSec}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          closingCard: { ...edl.closingCard, durationSec: Number(e.target.value) },
                        })
                      }
                      className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                      title="Closing card duration (seconds)"
                    />
                    {edl.closingCard.mode === 'custom_graphic' ? (
                      <select
                        value={edl.closingCard.customCardAssetId || ''}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            closingCard: {
                              ...edl.closingCard,
                              customCardAssetId: e.target.value || null,
                            },
                          })
                        }
                        className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                      >
                        <option value="">Select closing graphic…</option>
                        {imageAssets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        value={edl.closingCard.ctaLabel}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            closingCard: { ...edl.closingCard, ctaLabel: e.target.value },
                          })
                        }
                        placeholder="CTA button label"
                        className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                      />
                    )}
                  </div>
                  {edl.closingCard.mode === 'branded_card' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={edl.closingCard.headline}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            closingCard: { ...edl.closingCard, headline: e.target.value },
                          })
                        }
                        placeholder="Closing headline"
                        className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                      />
                      <input
                        value={edl.closingCard.eventDetails}
                        onChange={(e) =>
                          setEdl({
                            ...edl,
                            closingCard: { ...edl.closingCard, eventDetails: e.target.value },
                          })
                        }
                        placeholder="Date, time & location"
                        className="rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      Workspace Logo Watermark
                    </label>
                    <select
                      value={edl.logoOverlay.assetId || ''}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          logoOverlay: {
                            ...edl.logoOverlay,
                            assetId: e.target.value || null,
                            enabled: Boolean(e.target.value),
                          },
                        })
                      }
                      className="w-full rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                    >
                      <option value="">No logo watermark</option>
                      {imageAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-400 mb-1">
                      Logo Corner (Inside Safe Zone)
                    </label>
                    <select
                      value={edl.logoOverlay.position}
                      onChange={(e) =>
                        setEdl({
                          ...edl,
                          logoOverlay: {
                            ...edl.logoOverlay,
                            position: e.target.value as 'top_left' | 'top_right',
                          },
                        })
                      }
                      className="w-full rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                    >
                      <option value="top_right">Top Right</option>
                      <option value="top_left">Top Left</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: Speech & Music Audio Balance */}
            {activeTab === 'audio' && (
              <div className="rounded-2xl bg-[#15151E] border border-[#262634] p-4 space-y-4">
                <div>
                  <label className="flex justify-between text-xs font-bold text-white mb-1">
                    <span>Spoken Footage Level</span>
                    <span className="font-mono text-[#4ADE80]">{edl.audio.speechGainDb} dB</span>
                  </label>
                  <input
                    type="range"
                    min={-12}
                    max={6}
                    step={1}
                    value={edl.audio.speechGainDb}
                    onChange={(e) =>
                      setEdl({
                        ...edl,
                        audio: { ...edl.audio, speechGainDb: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#4ADE80]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-white mb-1 flex items-center gap-1.5">
                    <Music className="w-3.5 h-3.5 text-[#F5C518]" /> Approved Background Music
                  </label>
                  <select
                    value={edl.audio.musicAssetId || ''}
                    onChange={(e) =>
                      setEdl({
                        ...edl,
                        audio: { ...edl.audio, musicAssetId: e.target.value || null },
                      })
                    }
                    className="w-full rounded-xl bg-[#101016] border border-[#292938] px-3 py-2 text-xs text-white"
                  >
                    <option value="">No background music (speech only)</option>
                    {audioAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} ({a.approvedByEncif ? 'ENCIF Approved' : 'Uploaded'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="flex justify-between text-xs font-bold text-white mb-1">
                    <span>Music Level</span>
                    <span className="font-mono text-[#F5C518]">{edl.audio.musicGainDb} dB</span>
                  </label>
                  <input
                    type="range"
                    min={-30}
                    max={0}
                    step={1}
                    value={edl.audio.musicGainDb}
                    onChange={(e) =>
                      setEdl({
                        ...edl,
                        audio: { ...edl.audio, musicGainDb: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#F5C518]"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={edl.audio.duckMusicUnderSpeech}
                    onChange={(e) =>
                      setEdl({
                        ...edl,
                        audio: { ...edl.audio, duckMusicUnderSpeech: e.target.checked },
                      })
                    }
                  />
                  Automatically duck music underneath spoken audio for clear voice intelligibility
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="px-5 py-3.5 border-t border-[#1F1F2B] bg-[#14141B] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveProject}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F1F2D] hover:bg-[#2A2A3D] text-xs font-bold text-white"
          >
            <Save className="w-3.5 h-3.5" /> Save Edits (EDL v{project.edlVersion})
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || isRenderActive || edl.clips.length === 0}
              onClick={handleRenderMp4}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EE4216] hover:bg-[#FF5226] disabled:opacity-45 text-xs font-extrabold text-white"
            >
              {latestJob?.status === 'FAILED' ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5" /> Retry 9:16 MP4 Render
                </>
              ) : (
                <>
                  <Film className="w-3.5 h-3.5" /> {isRenderActive ? 'Rendering…' : 'Render 9:16 MP4'}
                </>
              )}
            </button>

            {renderAssetObj && (
              <a
                href={renderAssetObj.downloadUrl}
                download={renderAssetObj.fileName}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E1E2A] hover:bg-[#2A2A3A] border border-[#2F2F42] text-xs font-bold text-zinc-200"
              >
                <Download className="w-3.5 h-3.5" /> Download MP4
              </a>
            )}

            <button
              type="button"
              disabled={busy || !project.latestRenderAssetId}
              onClick={handleAttachToPost}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#3BD070] disabled:opacity-40 text-xs font-extrabold text-[#09090B]"
            >
              <Send className="w-3.5 h-3.5" /> Attach Render to Planned Post
            </button>

            {project.linkedVariantId && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateCalendar();
                }}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-sky-500/15 border border-sky-500/35 text-xs font-bold text-sky-300"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Open in Calendar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
