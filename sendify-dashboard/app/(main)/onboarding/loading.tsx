export default function Loading() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[#0d0d0f]">
      <div className="w-12 h-12 relative">
        <div className="absolute inset-0 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-full opacity-20 animate-ping" />
        <div className="absolute inset-1 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-full flex items-center justify-center">
          <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
      <p className="text-sm text-[#9A9A9A] animate-pulse">Setting up your account...</p>
    </div>
  )
}
