import { SkeletonTable } from '@/components/ui/Skeleton';

export default function LogbookLoading() {
  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <SkeletonTable rows={6} cols={4} />
    </div>
  );
}
