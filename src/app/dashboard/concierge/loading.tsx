import { SkeletonTable } from '@/components/ui/Skeleton';

export default function ConciergeLoading() {
  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <SkeletonTable rows={6} cols={5} />
    </div>
  );
}
