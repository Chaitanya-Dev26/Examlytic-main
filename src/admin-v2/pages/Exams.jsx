import { useState } from 'react';
import './exams/Exams.css';
import ExamsHeader from './exams/ExamsHeader';
import ExamStats from './exams/ExamStats';
import HeroBanner from './exams/HeroBanner';
import ManageExams from './exams/ManageExams';
import { SubjectInterestCard } from './exams/SubjectInsights';
import SubjectScores from './exams/SubjectScores';

export default function Exams() {
  const [search, setSearch] = useState('');

  return (
    <div className="v2-exams">
      <ExamsHeader search={search} onSearch={setSearch} />

      {/* Two columns: stats, banner and the exam list on the left; Most
          Interested Subjects and Subject Wise Average Score on the right. Each column keeps its own
          heights, so the banner stays its natural size. */}
      <div className="v2-exams__layout">
        <div className="v2-exams__main">
          <ExamStats />
          <HeroBanner />
          <ManageExams search={search} onSearch={setSearch} />
        </div>
        <aside className="v2-exams__side" aria-label="Subject insights">
          <SubjectInterestCard />
          <SubjectScores />
        </aside>
      </div>
    </div>
  );
}
