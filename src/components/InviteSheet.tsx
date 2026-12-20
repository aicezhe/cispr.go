"use client";

import { useState } from "react";
import { Meetup, meetupTitle } from "@/lib/data";
import { ApiError, api, useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { haptic, shareInvite } from "@/lib/telegram";
import { Icon } from "./Icon";
import { Avatar, Button, Sheet, Skeleton } from "./ui";

type Candidate = { id: string; firstName: string; username: string | null; photoUrl: string | null; reachable: boolean };
type Share = { link: string; text: string; shareUrl: string; preparedId: string | null };

// "Пригласить": the main way is Telegram's own share dialog (pick any chat). Below it, people you already
// met in earlier meetups, who let the bot write to them, can be invited with a bot message.
export function InviteSheet({ meetup, open, onClose }: { meetup: Meetup; open: boolean; onClose: () => void }) {
  const { showToast } = useStore();
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Every opening is a new request: without the counter the sheet showed the list of the previous opening until the answer arrived,
  // so someone already invited was offered again (and the tap on «Позвать» was answered with «уже приглашён»).
  const [opened, setOpened] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpened((n) => n + 1);
  }
  const candidates = useApi<Candidate[]>(open ? `/api/meetups/${meetup.id}/invite-candidates?o=${opened}` : null);

  const share = async () => {
    setBusy(true);
    setNotice("");
    try {
      const info = await api<Share>(`/api/meetups/${meetup.id}/share`, { body: {} });
      const result = await shareInvite(info.shareUrl, info.preparedId);
      if (result === "sent") {
        haptic("success");
        showToast("Приглашение отправлено");
        onClose();
      }
    } catch (e) {
      haptic("error");
      setNotice(e instanceof ApiError ? e.message : "Не получилось открыть приглашение");
    } finally {
      setBusy(false);
    }
  };

  const inviteProfile = async (c: Candidate) => {
    setSending(c.id);
    setNotice("");
    try {
      await api(`/api/meetups/${meetup.id}/invitations`, { body: { profileId: c.id } });
      haptic("success");
      showToast(`Приглашение отправлено: ${c.firstName}`);
    } catch (e) {
      haptic("error");
      setNotice(e instanceof ApiError ? e.message : "Не получилось отправить приглашение");
    } finally {
      setSending(null);
      candidates.reload(); // the list reflects who is now invited / can no longer be reached
    }
  };

  const list = candidates.data ?? [];
  return (
    <Sheet open={open} onClose={onClose} title="Пригласить">
      <p className="mb-5 mt-1 text-sm leading-relaxed text-muted">Отправьте ссылку на «{meetupTitle(meetup)}» в Telegram: выберите чат или человека.</p>
      <Button onClick={share} busy={busy}>
        <Icon name="send" size={18} /> Отправить в Telegram
      </Button>

      {(candidates.loading && !candidates.data) || list.length > 0 ? (
        <div className="mt-6">
          <p className="mb-2 text-[11px] uppercase tracking-wider text-muted">Вы уже встречались</p>
          {candidates.loading && !candidates.data && <Skeleton className="h-12" />}
          <ul className="max-h-52 space-y-1 overflow-y-auto">
            {list.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-1.5">
                <Avatar person={c} size={36} />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate">{c.firstName}</span>
                  {!c.reachable && <span className="block text-xs text-muted">Бот не может написать, отправьте ссылкой</span>}
                </span>
                <button
                  onClick={() => inviteProfile(c)}
                  disabled={!c.reachable || sending !== null}
                  className="press rounded-full border border-navy px-4 py-1.5 text-sm disabled:opacity-30"
                >
                  {sending === c.id ? "…" : "Позвать"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {notice && <p role="alert" className="mt-4 text-sm leading-relaxed text-gold">{notice}</p>}
      <div className="mt-5">
        <Button variant="ghost" onClick={onClose}>Закрыть</Button>
      </div>
    </Sheet>
  );
}
