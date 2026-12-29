export default function MacTerminal() {
  return (
    <div className="w-full max-w-md rounded-xl overflow-hidden border border-white/10 shadow-2xl">
      {/* Title bar */}
      <div className="bg-[#1A1A1D] px-4 py-2.5 flex items-center">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-red-500/80" />
          <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
          <div className="w-3 h-3 rounded-full bg-green-500/80" />
        </div>
        <span className="mx-auto text-xs text-[#9A9A9A] font-medium">bash — npm install</span>
      </div>

      {/* Content */}
      <div className="bg-black/80 px-5 py-5 font-mono text-sm">
        <div className="flex items-center gap-2 text-white/90">
          <span className="text-green-400">$</span>
          <span className="text-[#FFC700]">npm</span>
          <span className="text-white/70">i</span>
          <span className="text-[#FF4D00] font-semibold">sendify</span>
          <span className="animate-pulse">▌</span>
        </div>
      </div>
    </div>
  )
}
