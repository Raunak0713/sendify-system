"use client"

import Footer from "../components/footer"
import HeroSection from "../components/HeroSection"
import Navbar from "../components/Navbar"

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#0d0d0f]">
      <Navbar />
      <HeroSection />
      <Footer />
    </div>
  )
}
