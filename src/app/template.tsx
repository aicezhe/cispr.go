"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { commitNavigation, directionTo } from "@/lib/nav";

// Unlike layout.tsx, a template is re-created on every navigation, so each new screen mounts fresh
// and plays its enter animation. The bottom nav lives in PhoneShell (a layout), so it is not touched.
// Direction is decided once at mount; classes are defined in globals.css from the motion config.
export default function Template({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [dir] = useState(() => directionTo(path));
  useEffect(() => commitNavigation(path), [path]);
  return <div className={`page-${dir} flex flex-1 flex-col`}>{children}</div>;
}
