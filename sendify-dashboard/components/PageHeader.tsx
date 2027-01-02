import { type ReactNode, type Ref } from "react"

interface PageHeaderProps {
  title: string
  headingId?: string
  headingRef?: Ref<HTMLHeadingElement>
  /** Sits beside the title. */
  badge?: ReactNode
  action?: ReactNode
  /** Draws the thick rule. Pages that start with a breadcrumb rule leave it out. */
  ruled?: boolean
}

export function PageHeader({ title, headingId, headingRef, badge, action, ruled = true }: PageHeaderProps) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-5 ${ruled ? "border-b-4 pb-6" : ""}`}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3">
        <h1 id={headingId} ref={headingRef} tabIndex={-1} className="display min-w-0 text-[2.75rem] wrap-anywhere sm:text-6xl xl:text-7xl">
          {title}
        </h1>
        {badge}
      </div>
      {action}
    </div>
  )
}

export function PageBody({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex max-w-[90rem] flex-col gap-8 px-5 pt-6 pb-14 sm:px-8 sm:pt-9 lg:px-10">{children}</div>
}
