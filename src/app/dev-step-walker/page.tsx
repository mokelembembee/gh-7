"use client";

// TEMPORARY — delete after screenshotting. Renders StepWalker in isolation so
// the cooking bubble's method can be seen without driving a live cook session.

import { StepWalker } from "@/components/chat/cook-bubble";

const STEPS = [
  "Siapkan bahan yang akan digunakan",
  "Bersihkan pakcoy, rebus dan beri sedikit garam, hingga daun layu. Kemudian blender dengan sedikit air hingga halus.",
  "Iris² tipis bawang, kemudian tumis hingga wangi",
  "Masukkan nasi, aduk rata dengan bumbu soto sampai tercampur seluruhnya.",
  "Sajikan selagi hangat dengan taburan bawang goreng.",
];

export default function Page() {
  return (
    <div className="mx-auto max-w-sm space-y-2 p-4">
      <div className="space-y-2 rounded-2xl rounded-tl-md border border-border bg-card p-3">
        <p className="text-sm font-medium">Cook it.</p>
        <p className="text-xs text-muted-foreground">
          Follow along, one step at a time. I&rsquo;ll tell you what you were making when
          you&rsquo;re done.
        </p>
        <p className="text-xs text-muted-foreground">
          You&rsquo;re working with: <span className="text-foreground">pakcoy, nasi, bawang</span>
        </p>
        <StepWalker steps={STEPS} />
      </div>
    </div>
  );
}
