"""U.S. News 'Best National Universities' top ~100 (2026 edition), as IPEDS institution names (HD2023 INSTNM).
TOP50: ranks 1-50 (incl. ties) verified against a published 2026 list (collegekickstart.com summary of
U.S. News 2026). REST: ranks ~51-105 compiled from memory of the 2025/2026 editions -- APPROXIMATE; ties near
100 mean the 'top 100' is ~100-105 schools. Membership errors at the margin move aggregate shares little
(see sensitivity in iq_top100_params.json)."""
TOP50 = [
    'Princeton University', 'Massachusetts Institute of Technology', 'Harvard University', 'Stanford University',
    'Yale University', 'University of Chicago', 'Duke University', 'Johns Hopkins University', 'Northwestern University',
    'University of Pennsylvania', 'California Institute of Technology', 'Cornell University', 'Brown University',
    'Dartmouth College', 'Columbia University in the City of New York', 'University of California-Berkeley',
    'Rice University', 'University of California-Los Angeles', 'Vanderbilt University', 'Carnegie Mellon University',
    'University of Michigan-Ann Arbor', 'University of Notre Dame', 'Washington University in St Louis',
    'Emory University', 'Georgetown University', 'University of North Carolina at Chapel Hill',
    'University of Virginia-Main Campus', 'University of Southern California', 'University of California-San Diego',
    'University of Florida', 'The University of Texas at Austin', 'Georgia Institute of Technology-Main Campus',
    'New York University', 'University of California-Davis', 'University of California-Irvine', 'Boston College',
    'Tufts University', 'University of Illinois Urbana-Champaign', 'University of Wisconsin-Madison',
    'University of California-Santa Barbara', 'Ohio State University-Main Campus', 'Boston University',
    'Rutgers University-New Brunswick', 'University of Maryland-College Park', 'University of Washington-Seattle Campus',
    'Lehigh University', 'Northeastern University', 'Purdue University-Main Campus', 'University of Georgia',
    'University of Rochester',
]
REST = [
    'Texas A & M University-College Station', 'Virginia Polytechnic Institute and State University', 'Wake Forest University',
    'Case Western Reserve University', 'Florida State University', 'University of Minnesota-Twin Cities', 'William & Mary',
    'Pennsylvania State University-Main Campus', 'University of Massachusetts-Amherst', 'University of Pittsburgh-Pittsburgh Campus',
    'Rensselaer Polytechnic Institute', 'Stony Brook University', 'University of Connecticut', 'Brandeis University',
    'Michigan State University', 'Santa Clara University', 'Tulane University of Louisiana', 'George Washington University',
    'Indiana University-Bloomington', 'Syracuse University', 'University of California-Riverside',
    'University of California-Santa Cruz', 'Colorado School of Mines', 'University of Miami', 'Villanova University',
    'North Carolina State University at Raleigh', 'Southern Methodist University', 'Stevens Institute of Technology',
    'Worcester Polytechnic Institute', 'Binghamton University', 'Clemson University', 'University at Buffalo',
    'Fordham University', 'Baylor University', 'Howard University', 'Pepperdine University', 'Marquette University',
    'University of Delaware', 'University of Illinois Chicago', 'University of Iowa', 'University of South Florida',
    'New Jersey Institute of Technology', 'University of Oregon', 'Yeshiva University', 'Texas Christian University',
    'University of California-Merced', 'Rutgers University-Newark', 'Temple University', 'University of Colorado Boulder',
    'American University', 'Gonzaga University', 'Rochester Institute of Technology', 'University of San Diego',
    'The University of Tennessee-Knoxville',
]
# lowest-confidence members (for sensitivity: drop these)
MARGINAL = REST[-14:]
