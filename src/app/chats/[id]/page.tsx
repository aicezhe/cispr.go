"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Meetup, meetupTitle } from "@/lib/data";
import { useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { haptic } from "@/lib/telegram";
import { Icon } from "@/components/Icon";
import { AvatarStack, Button, Empty, ErrorBox, Header } from "@/components/ui";

// The group chat itself needs a realtime backend, which this version does not have yet.
// Until then the screen is honest about it: messages are notes saved on this device only.
export default function ChatRoom({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: m, error, reload } = useApi<Meetup>(`/api/meetups/${id}`);
  const { notes, addNote } = useStore();
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const list = notes[id] ?? [];

  // Keep the newest message in view.
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [list.length]);

  if (error) return <><Header /><ErrorBox message={error.message} onRetry={reload} /></>;
  if (!m) return <Header />;
  if (!m.joined)
    return (
      <>
        <Header title={meetupTitle(m)} />
        <Empty icon="chat" title="Чат для участников" text="Чат откроется после того, как вы присоединитесь к встрече." action={<Button href={`/meetups/${id}`}>К встрече</Button>} />
      </>
    );

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    haptic("tap");
    addNote(id, t);
    setText("");
  };

  return (
    <div className="flex flex-1 flex-col">
      <Header
        title={meetupTitle(m)}
        right={
          <Link href={`/meetups/${id}`} className="pr-1">
            <AvatarStack people={m.participants} max={3} size={26} />
          </Link>
        }
      />
      <p className="mx-4 mb-2 rounded-2xl border border-dashed border-gold/60 px-4 py-3 text-xs leading-relaxed text-muted">
        Общий чат группы появится в одном из следующих обновлений. Пока сообщения видите только вы, на этом устройстве.
        Договориться с группой можно в Telegram по ссылкам на участников на странице встречи.
      </p>
      <div className="flex-1 space-y-2 px-4 pb-4 pt-2">
        {list.map((n) => (
          <div key={n.id} className="bubble-in flex justify-end">
            <div className="max-w-[76%] rounded-3xl rounded-br-lg bg-navy px-4 py-2.5 text-[14px] leading-snug text-cream">
              {n.text}
              <span className="ml-2 text-[10px] text-cream/50">{n.at}</span>
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="sticky bottom-0 flex items-center gap-2 border-t border-line bg-page px-4 pb-5 pt-3"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Заметка для себя"
          className="h-11 flex-1 rounded-full border border-line bg-cream px-5 text-sm outline-none placeholder:text-muted focus:border-navy"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          aria-label="Сохранить"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-navy text-cream transition active:scale-90 disabled:opacity-30"
        >
          <Icon name="send" size={18} />
        </button>
      </form>
    </div>
  );
}
