import { Skeleton, SkeletonStats } from '@/components/ui/Skeleton';

export default function DashboardLoading() {
  return (
    <div className="space-y-6 max-w-5xl">
      <div className="space-y-2">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-56" />
      </div>
      <SkeletonStats count={4} />
      <SkeletonStats count={4} />
    </div>
  );
}
