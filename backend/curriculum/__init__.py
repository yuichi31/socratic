"""Phase 2 retention engine: syllabus, calibration, checkpoints, final exam, grading.

  models.py       Assignment / AssignmentItem / Answer / ItemGrade (stored in ProjectState)
  progress.py     progress rules on ProjectState: misconceptions, depth, calibration, mastery
  syllabus.py     chapter outline from slide text (model proposes, code repairs spans)
  assignments.py  checkpoint + final exam generation and item validation
  grading.py      per-item grading (exact rules for blanks; model for text, sketches, teach-back)
  prompts.py      every curriculum prompt
  service.py      CurriculumService: the I/O around all of the above
"""
