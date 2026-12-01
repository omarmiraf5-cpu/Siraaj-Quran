"use client";

import { useParams } from "next/navigation";
import { StudentFile } from "@/components/StudentFile";

export default function AdminStudentFilePage() {
  const { id } = useParams<{ id: string }>();
  return <StudentFile studentId={id} />;
}
