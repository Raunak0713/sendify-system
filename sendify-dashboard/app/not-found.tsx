import Link from "next/link"
import { SearchX } from "lucide-react"
import { Logo } from "../components/Logo"
import { MessagePage } from "../components/MessagePage"
import { Button } from "../components/ui/button"

export default function NotFound() {
  return (
    <>
      <header className="border-b-2 px-5 py-4 sm:px-10">
        <Link href="/" className="inline-flex min-h-11 items-center rounded-control"><Logo /></Link>
      </header>
      <main>
        <MessagePage
          title="Page not found"
          description="There is no page at this address. Check the link, or start again from the home page."
          icon={<SearchX />}
          tone="lavender"
          action={<Button asChild size="lg"><Link href="/">Back to home</Link></Button>}
        />
      </main>
    </>
  )
}
