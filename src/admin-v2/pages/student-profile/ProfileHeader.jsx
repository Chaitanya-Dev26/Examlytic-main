import { Link } from 'react-router-dom';
import { LuChevronLeft, LuDownload, LuShieldAlert } from 'react-icons/lu';
import Avatar from '../../components/Avatar';
import { Button, Card } from '../../components/ui';
import { ADMIN_V2_BASE } from '../../layout/navItems';

const STATUS_LABEL = { live: 'Live in exam', active: 'Active', inactive: 'Inactive' };

const fmtDate = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', year: 'numeric' });

export default function ProfileHeader({ student, onReport, onDownloadReport, downloading }) {
  return (
    <Card className="v2-profile-head">
      <div className="v2-profile-head__id">
        <Link to={`${ADMIN_V2_BASE}/students`} className="v2-icon-btn" aria-label="Back to Students" title="Back to Students">
          <LuChevronLeft aria-hidden="true" />
        </Link>
        <Avatar name={student.user_name} src={student.user_avatar} size={64} />
        <div className="v2-profile-head__text">
          <div className="v2-profile-head__name">
            <h1 className="h2">{student.user_name}</h1>
            <span className={`v2-status v2-status--${student.status}`}>
              <span className="v2-status__dot" aria-hidden="true" />
              {STATUS_LABEL[student.status]}
            </span>
          </div>
          <p className="v2-profile-head__meta">
            {student.class_name && <span className="v2-badge">{student.class_name}</span>}
            {student.roll_no && (
              <>
                <span>Roll {student.roll_no}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="v2-profile-head__email" title={student.email}>
              {student.email}
            </span>
            <span aria-hidden="true">·</span>
            <span>Joined {fmtDate(student.created_at)}</span>
          </p>
        </div>
      </div>

      <div className="v2-profile-head__actions">
        <Button variant="outline" className="v2-btn--danger-outline" onClick={onReport}>
          <LuShieldAlert aria-hidden="true" /> Report incident
        </Button>
        <Button onClick={onDownloadReport} disabled={downloading}>
          <LuDownload aria-hidden="true" /> {downloading ? 'Preparing…' : 'Download full report'}
        </Button>
      </div>
    </Card>
  );
}
