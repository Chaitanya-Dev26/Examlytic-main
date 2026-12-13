import { useState } from 'react';
import { LuDownload, LuFileUp, LuScanFace, LuUserPlus } from 'react-icons/lu';
import './students/Students.css';
import PageHeader from '../components/PageHeader';
import { Button } from '../components/ui';
import { useToast } from '../components/toast/toastContext';
import InviteStudentsModal from '../components/InviteStudentsModal';
import StudentStats from './students/StudentStats';
import StudentsTable from './students/StudentsTable';
import IntegrityOverview from './students/IntegrityOverview';
import TopPerformers from './students/TopPerformers';
import RosterImportModal from './students/RosterImportModal';
import FacePhotosModal from './students/FacePhotosModal';
import { listExams } from '../data/exams';
import { listStudents } from '../data/students';
import { fetchCached, useData } from '../data/useData';
import { downloadCsv, STUDENT_CSV_COLUMNS } from '../utils/csv';
import NotificationBell from '../components/notifications/NotificationBell';

export default function Students() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // 'invite' | 'import' | 'faces' | null
  const students = useData(listStudents).data || [];
  const exams = useData(listExams).data || [];

  const exportAll = async () => {
    try {
      downloadCsv('students.csv', STUDENT_CSV_COLUMNS, await fetchCached(listStudents));
    } catch (err) {
      toast({ message: `Couldn't export students. ${err.message || ''}`.trim(), tone: 'danger' });
    }
  };

  const closeModal = () => setModal(null);

  return (
    <div className="v2-students-page">
      <PageHeader
        title="Students"
        showDate
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search by name, email or roll no..."
      >
        <NotificationBell />
        {/* Second line of the header: the page's buttons. */}
        <div className="v2-students-page__tools">
          <Button variant="outline" onClick={() => setModal('faces')} className="v2-students-page__export">
            <LuScanFace aria-hidden="true" /> Face photos
          </Button>
          <Button variant="outline" onClick={() => setModal('import')} className="v2-students-page__export">
            <LuFileUp aria-hidden="true" /> Import CSV
          </Button>
          <Button variant="outline" onClick={exportAll} className="v2-students-page__export">
            <LuDownload aria-hidden="true" /> Export CSV
          </Button>
          <Button onClick={() => setModal('invite')} className="v2-students-page__invite">
            Invite Students <LuUserPlus aria-hidden="true" />
          </Button>
        </div>
      </PageHeader>

      {/* Like the original page: stats across the top, then the student list
          with Integrity Overview and Top Performers stacked on the right. */}
      <StudentStats />

      <div className="v2-students-page__layout">
        <StudentsTable search={search} />
        <aside className="v2-students-page__side" aria-label="Integrity and top performers">
          <IntegrityOverview />
          <TopPerformers />
        </aside>
      </div>

      <InviteStudentsModal open={modal === 'invite'} onClose={closeModal} exams={exams} />
      <RosterImportModal open={modal === 'import'} onClose={closeModal} students={students} />
      <FacePhotosModal open={modal === 'faces'} onClose={closeModal} students={students} />
    </div>
  );
}
