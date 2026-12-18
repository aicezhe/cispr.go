"use client";

import { useState } from "react";
import { Profile } from "@/lib/data";
import { ApiError, api } from "@/lib/api";
import { useMe, useStore } from "@/lib/store";
import { tg } from "@/lib/telegram";
import { Avatar, Button } from "@/components/ui";

export default function ProfilePage() {
  const me = useMe();
  const { mine, setMe, showToast } = useStore();
  const [bio, setBio] = useState(me.bio ?? "");
  const [busy, setBusy] = useState(false);
  const dirty = bio.trim() !== (me.bio ?? "");

  const save = async () => {
    setBusy(true);
    try {
      setMe(await api<Profile>("/api/me", { method: "PATCH", body: { bio } }));
      showToast("Сохранено");
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : "Не получилось сохранить");
    } finally {
      setBusy(false);
    }
  };

  // Test-only: switch between the three test users when the app runs in a plain browser.
  const devSwitch = (n: number) => {
    localStorage.setItem("go-dev-user", String(n));
    localStorage.removeItem("go-token");
    window.location.reload(); // full reload so the app signs in again as the chosen user
  };

  return (
    <div className="pb-28">
      <div className="flex flex-col items-center px-5 pb-6 pt-8">
        <Avatar person={me} size={84} />
        <h1 className="mt-4 font-serif text-3xl">{me.firstName}</h1>
        {me.username && <p className="text-sm italic text-gold">@{me.username}</p>}
      </div>

      <div className="mx-5 grid grid-cols-2 divide-x divide-line rounded-3xl border border-line bg-cream py-4 text-center">
        <div>
          <p className="font-serif text-2xl">{mine?.length ?? "–"}</p>
          <p className="text-[11px] uppercase tracking-wider text-muted">впереди встреч</p>
        </div>
        <div>
          <p className="font-serif text-2xl">{mine ? mine.filter((m) => m.isCreator).length : "–"}</p>
          <p className="text-[11px] uppercase tracking-wider text-muted">вы организатор</p>
        </div>
      </div>

      <section className="px-5 pt-7">
        <h2 className="mb-3 font-serif text-xl">О себе</h2>
        <textarea
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={300}
          rows={4}
          placeholder="Пара слов о себе: чем увлекаетесь, что любите"
          className="w-full rounded-3xl border border-line bg-cream p-4 text-sm outline-none placeholder:text-muted focus:border-navy"
        />
        <div className="mt-1 text-right text-[11px] text-muted">{bio.length}/300</div>
        {dirty && (
          <div className="mt-3">
            <Button onClick={save} busy={busy}>Сохранить</Button>
          </div>
        )}
      </section>

      {process.env.NODE_ENV !== "production" && !tg()?.initData && (
        <section className="px-5 pt-8">
          <h2 className="mb-3 text-[11px] uppercase tracking-wider text-muted">Режим разработки: тестовый пользователь</h2>
          <div className="flex gap-2">
            {["Аня", "Марко", "Джулия"].map((name, i) => (
              <button key={name} onClick={() => devSwitch(i)} className="flex-1 rounded-full border border-line bg-cream py-2.5 text-sm press">
                {name}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
