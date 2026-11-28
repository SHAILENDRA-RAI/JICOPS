import type { FeedItem, Member } from "../types";

const names = [
  "Shailendra Rai", "Krishna Mehta", "Rahul Verma", "Aman Kapoor", "Priya Nair",
  "Ankit Shah", "Rudra Sen", "Bhavya Joshi", "Aarav Malhotra", "Aditi Rao",
  "Neha Iyer", "Kabir Singh", "Riya Patel", "Arjun Das", "Meera Kulkarni",
  "Dev Khanna", "Ishita Bose", "Karan Bhat", "Sanya Gupta", "Vihaan Jain",
  "Naina Roy", "Rohan Sethi", "Tara Menon", "Aditya Pillai", "Maya Desai",
  "Siddharth Rao", "Ananya Paul", "Yash Arora", "Diya Thomas", "Neil Fernandes",
];
const activities = [
  ["At IIT Bombay", "Near the main auditorium"], ["Exploring", "Neighbourhood patrol around Powai"],
  ["Travelling", "On the way to headquarters"], ["Networking", "Meeting founders at the summit"],
  ["Having food", "Refuelling near the lakeside"], ["At accommodation", "Safe house secured"],
  ["Free", "Available for a side quest"], ["Resting", "Recharging for the next mission"],
];
const states = ["live", "live", "live", "live", "stale", "live", "paused"] as const;

export const members: Member[] = names.map((name, index) => {
  const [activity, activityDetail] = activities[index % activities.length];
  const sharing = states[index % states.length];
  return {
    id: index + 1, name, initials: name.split(" ").map((n) => n[0]).join("").slice(0, 2),
    role: index === 0 ? "Mission Admin" : "Crew member",
    college: index % 3 === 0 ? "JIC · Computer Science" : index % 3 === 1 ? "JIC · Business" : "JIC · Design",
    activity, activityDetail, sharing,
    lastSeen: sharing === "live" ? `${8 + index * 3} sec ago` : sharing === "stale" ? `${12 + index} min ago` : "Sharing paused",
    distance: `${(0.18 + index * 0.13).toFixed(1)} km`, phone: "+919876543210",
    photo: `https://i.pravatar.cc/240?img=${(index % 60) + 1}`,
    x: 13 + ((index * 23) % 74), y: 16 + ((index * 31) % 65),
    favorite: index === 1 || index === 4 || index === 8,
  };
});
export const feed: FeedItem[] = [
  { id: 1, member: "Krishna", action: "Reached IIT Bombay.", time: "2 min ago", kind: "arrival" },
  { id: 2, member: "Rahul", action: "Updated activity: Exploring campus.", time: "5 min ago", kind: "status" },
  { id: 3, member: "Priya", action: "Checked in at the hotel.", time: "8 min ago", kind: "checkin" },
  { id: 4, member: "Mission Control", action: "Main gate rendezvous moved to 10:30.", time: "16 min ago", kind: "notice" },
  { id: 5, member: "Aman", action: "Paused location sharing.", time: "24 min ago", kind: "status" },
];
export const stats = [
  { value: 30, label: "Total members" }, { value: 24, label: "Sharing location" },
  { value: 18, label: "Online now" }, { value: 6, label: "At IIT Bombay" },
];
