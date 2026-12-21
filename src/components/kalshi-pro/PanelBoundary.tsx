import { Component, type ErrorInfo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'

interface Props { name: string; children: ReactNode }
interface State { error: Error | null }

/** Keeps one panel's failure inside that panel, with a way to try it again. */
export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Kalshi Pro Analyzer: ${this.props.name} failed`, error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return <div className="kpa-failed" role="alert">
      <TriangleAlert size={16} aria-hidden/>
      <div>
        <strong>{this.props.name} stopped working.</strong>
        <p>{this.state.error.message || 'Something went wrong while drawing it.'}</p>
        <button type="button" className="kpa-btn" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    </div>
  }
}

export function Skeleton({ rows = 6, height = 18 }: { rows?: number; height?: number }) {
  return <div className="kpa-skeleton" aria-hidden>
    {Array.from({ length: rows }, (_, index) => <span key={index} style={{ height, width: `${70 + ((index * 37) % 30)}%` }}/>)}
  </div>
}
