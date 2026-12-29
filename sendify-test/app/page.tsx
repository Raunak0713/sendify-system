"use client"
import HeroSection from "@/components/HeroSection";
import Navbar from "@/components/Navbar";
import { NotificationFeed } from "sendify";

const page = () => {
  return (
    <div className="h-screen md:overflow-hidden">
      {/* <Navbar />
      <HeroSection /> */}
      <NotificationFeed userId="nq" />
    </div>
  );
};

export default page