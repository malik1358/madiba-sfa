import SkeletonHandoff, { CardListSkeleton, TableSkeleton } from "../../../components/SkeletonHandoff";

export default function LoadingScreen({ title, subtitle }) {
  return (
    <main className="auditPage">
      <div className="auditShell">
        <div className="auditBrand">MADIBA SFA</div>
        <h1>{title}</h1>
        <p className="auditSubtitle">{subtitle}</p>
        <SkeletonHandoff loading skeleton={(
          <>
            <CardListSkeleton cards={3} />
            <TableSkeleton rows={6} columns={5} />
          </>
        )} label={subtitle}>
          <p className="auditSubtitle">{subtitle}</p>
        </SkeletonHandoff>
      </div>
    </main>
  );
}
