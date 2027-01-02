"use client"

import { useQuery } from "convex/react"
import { api } from "../../../convex/_generated/api"
import { useAuth } from "@clerk/nextjs"
import Link from "next/link"
import { Folder, Bell, CreditCard, TrendingUp, ArrowRight } from "lucide-react"
import { Skeleton } from "../../../components/ui/skeleton"
import { getNotificationBalance } from "../../../lib/notification-balance"

export default function DashboardPage() {
  const { isLoaded } = useAuth()
  const projects = useQuery(api.project.getAllProjects, {})
  const owner = useQuery(api.owner.checkExisting, {})

  if (projects === undefined || owner === undefined || !isLoaded) {
    return (
      <div className="p-6 lg:p-8 space-y-8">
        {/* Header skeletons */}
        <div className="animate-fade-in">
          <Skeleton className="h-9 w-48 rounded-lg bg-white/5" />
          <Skeleton className="h-5 w-72 rounded-lg bg-white/5 mt-2" />
        </div>
        {/* Stat card skeletons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/5">
              <Skeleton className="w-10 h-10 rounded-xl bg-white/5 mb-4" />
              <Skeleton className="h-4 w-24 rounded-lg bg-white/5 mb-2" />
              <Skeleton className="h-8 w-16 rounded-lg bg-white/5 mb-3" />
              <Skeleton className="h-1.5 w-full rounded-full bg-white/5" />
            </div>
          ))}
        </div>
        {/* Quick action skeletons */}
        <div className="animate-fade-in-up delay-300">
          <Skeleton className="h-6 w-36 rounded-lg bg-white/5 mb-4" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[...Array(2)].map((_, i) => (
              <div key={i} className="rounded-2xl bg-[#1A1A1D]/60 border border-white/5 p-5">
                <div className="flex items-center gap-4">
                  <Skeleton className="w-12 h-12 rounded-xl bg-white/5 shrink-0" />
                  <div className="flex-1">
                    <Skeleton className="h-5 w-36 rounded-lg bg-white/5 mb-1" />
                    <Skeleton className="h-4 w-48 rounded-lg bg-white/5" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  const { allocation, charged, remaining, usagePercent } = getNotificationBalance(owner)
  const projectCount = projects?.length ?? 0
  const projectLimit = owner?.maxProjects ?? 3

  const stats = [
    {
      label: "Total Projects",
      value: projectCount,
      detail: `of ${projectLimit.toLocaleString("en-IN")} allowed`,
      progress: Math.min((projectCount / Math.max(projectLimit, 1)) * 100, 100),
      icon: Folder,
    },
    {
      label: "Notifications Remaining",
      value: remaining,
      icon: CreditCard,
    },
    {
      label: "Notifications Charged",
      value: charged,
      detail: `${Math.floor(usagePercent)}% of ${allocation.toLocaleString("en-IN")} used`,
      progress: usagePercent,
      icon: Bell,
    },
    {
      label: "Total Notification Allocation",
      value: allocation,
      icon: TrendingUp,
    },
  ]

  return (
    <div className="p-6 lg:p-8 space-y-8">
      {/* Header */}
      <div className="animate-fade-in">
        <h1 className="text-3xl font-bold tracking-tight text-white">Dashboard</h1>
        <p className="text-[#9A9A9A] mt-1">Overview of your Sendify usage</p>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {stats.map((stat, i) => (
          <div
            key={stat.label}
            className="relative bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06] transition-all"
            style={{ animation: `fade-in-up 0.5s ease-out ${i * 0.1}s both` }}
          >
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] flex items-center justify-center mb-4">
              <stat.icon className="w-5 h-5 text-[#9A9A9A]" />
            </div>
            <p className="text-sm text-[#9A9A9A] font-medium">{stat.label}</p>
            <p className="text-2xl font-bold text-white mt-1">
              {stat.value.toLocaleString("en-IN")}
            </p>
            {stat.detail && <p className="mt-1 text-sm text-[#9A9A9A]">{stat.detail}</p>}
            {/* The text above states the count and its limit, so the bar stays decorative. */}
            {stat.progress !== undefined && (
              <div className="mt-3 h-1.5 bg-white/5 rounded-full overflow-hidden" aria-hidden="true">
                <div
                  className="h-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-full transition-all duration-1000"
                  style={{ width: `${stat.progress}%` }}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Quick actions */}
      <div className="animate-fade-in-up delay-300">
        <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-5">Quick Actions</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link
            href="/dashboard/projects"
            className="group flex items-center justify-between rounded-2xl bg-[#1A1A1D]/60 backdrop-blur-sm border border-white/[0.06] p-5 hover:border-[#FF4D00]/20 hover:bg-[#1A1A1D]/80 transition-all hover:-translate-y-0.5"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-white/[0.05] flex items-center justify-center">
                <Folder className="w-5 h-5 text-[#9A9A9A]" />
              </div>
              <div>
                <p className="font-semibold text-white">Manage Projects</p>
                <p className="text-sm text-[#9A9A9A]">Create and manage your projects</p>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-[#9A9A9A] group-hover:text-[#FFC700] group-hover:translate-x-1 transition-all" />
          </Link>
          <Link
            href="/dashboard/billing"
            className="group flex items-center justify-between rounded-2xl bg-[#1A1A1D]/60 backdrop-blur-sm border border-white/[0.06] p-5 hover:border-[#FF4D00]/20 hover:bg-[#1A1A1D]/80 transition-all hover:-translate-y-0.5"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-white/[0.05] flex items-center justify-center">
                <CreditCard className="w-5 h-5 text-[#9A9A9A]" />
              </div>
              <div>
                <p className="font-semibold text-white">View Billing</p>
                <p className="text-sm text-[#9A9A9A]">Check your notifications and usage</p>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-[#9A9A9A] group-hover:text-[#FFC700] group-hover:translate-x-1 transition-all" />
          </Link>
        </div>
      </div>
    </div>
  )
}
