import Link from "next/link"

/** `section` names a page below the project. */
export function ProjectBreadcrumb({ projectId, projectName, section }: {
  projectId: string
  projectName: string
  section?: string
}) {
  const link = "rounded-sm py-1.5 hover:underline hover:underline-offset-4"
  const current = "py-1.5 font-semibold wrap-anywhere"
  return (
    <nav aria-label="Breadcrumb" className="border-b-2 pb-3 text-lg font-medium">
      <ol className="flex flex-wrap items-center gap-x-2">
        <li><Link href="/dashboard/projects" className={link}>Projects</Link></li>
        <li aria-hidden="true">/</li>
        <li className="min-w-0">
          {section
            ? <Link href={`/dashboard/projects/${projectId}`} className={`${link} wrap-anywhere`}>{projectName}</Link>
            : <span aria-current="page" className={current}>{projectName}</span>}
        </li>
        {section && (
          <>
            <li aria-hidden="true">/</li>
            <li><span aria-current="page" className={current}>{section}</span></li>
          </>
        )}
      </ol>
    </nav>
  )
}
