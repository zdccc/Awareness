export type Remote = { url: string; branch: string }
export type PackageKind = 'source' | 'process' | 'app'
export type PackageVersion = { kind: PackageKind; id: string; version: string }
export type RepositoryStatus = {
  remote: Remote | null
  pending: number
  commit: string
  problem: string
  syncing: boolean
  deployed: PackageVersion[]
  releases: (PackageVersion & { title: string; synced: boolean })[]
}
