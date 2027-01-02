"use client"

import { Component, type ReactNode } from "react"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { MessagePage } from "./MessagePage"
import { Button } from "./ui/button"

interface Props {
  children: ReactNode
  fallback?: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback

      return (
        <MessagePage
          role="alert"
          title="Something went wrong"
          description={this.state.error?.message || "An unexpected error occurred."}
          icon={<AlertTriangle />}
          action={<Button size="lg" onClick={this.handleRetry}><RefreshCw aria-hidden="true" />Try again</Button>}
        />
      )
    }

    return this.props.children
  }
}
