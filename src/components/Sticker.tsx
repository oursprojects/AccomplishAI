import Image from "next/image";

type Design = "plane" | "journal" | "summit" | "coffee" | "graph" | "folder";

export function Sticker({ design, size = 64 }: { design: Design; size?: number }) {
  return <Image src={`/stickers/${design}.webp`} alt="" unoptimized width={size} height={size}
    className="workspace-sticker shrink-0 select-none" draggable={false} />;
}
